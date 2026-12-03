/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST schemas are normalized at this server-only boundary. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import {
  createAzureStudentAlert,
  getAzureAlertNotificationContext,
  listAzureTherapistAlerts,
  markAzureAlertAttended,
} from "@/lib/chatbot/azure-alerts";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createStudentAlert } from "@/lib/chatbot/alerts";
import { todayInPeru } from "@/lib/dates";
import sql from "mssql";
import { sendEmailJsTestNotification } from "@/lib/email/emailjs";

export const dynamic = "force-dynamic";

export async function GET() {
  const app = await getApplicationContext();
  if (app.backend === "azure") {
    if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
    if (app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta || app.profile.isDemo !== true) {
      return NextResponse.json({ error: "Solo el terapeuta asignado puede consultar estos avisos." }, { status: 403 });
    }
    try {
      const alerts = await listAzureTherapistAlerts(app.pool, app.profile.id_terapeuta);
      return NextResponse.json({ alerts }, { headers: { "Cache-Control": "no-store, private" } });
    } catch (error) {
      console.error("No se pudieron consultar los avisos de chat en Azure SQL:", error);
      return NextResponse.json({
        error: "El registro de avisos de Azure requiere instalar database/azure-sql/012_chatbot_alertas.sql en ResiliaUNT_DB.",
        storageMigrationRequired: true,
      }, { status: 503 });
    }
  }

  const { user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "terapeuta" || !profile.id_terapeuta) {
    return NextResponse.json({ error: "Solo el terapeuta asignado puede consultar estos avisos." }, { status: 403 });
  }

  const admin = createSupabaseAdminClient() as any;
  const { data: therapist, error: therapistError } = await admin.schema("oltp_resiliencia").from("terapeuta")
    .select("id_terapeuta,codigo_terapeuta").eq("id_terapeuta", profile.id_terapeuta)
    .eq("activo", true).like("codigo_terapeuta", "DEMO-%").maybeSingle();
  if (therapistError || !therapist) return NextResponse.json({ error: "El asistente solo está disponible para perfiles sintéticos habilitados." }, { status: 403 });

  const today = todayInPeru();
  const { data: assignments, error: assignmentsError } = await admin.schema("oltp_resiliencia")
    .from("terapeuta_estudiante").select("id_estudiante")
    .eq("id_terapeuta", profile.id_terapeuta).eq("activo", true)
    .lte("fecha_inicio", today).or("fecha_fin.is.null,fecha_fin.gte." + today);
  if (assignmentsError) return NextResponse.json({ error: "No se pudo validar la cartera profesional." }, { status: 500 });
  const assignedIds = [...new Set((assignments ?? []).map((row: any) => Number(row.id_estudiante)))];
  if (!assignedIds.length) return NextResponse.json({ alerts: [] });

  const { data: alerts, error } = await admin.from("chatbot_alertas")
    .select("id_alerta,id_estudiante,tipo,estado,creada_en")
    .eq("id_terapeuta", profile.id_terapeuta).eq("estado", "pendiente")
    .in("id_estudiante", assignedIds)
    .order("creada_en", { ascending: false }).limit(25);
  if (error) return NextResponse.json({ error: "No se pudieron cargar los avisos." }, { status: 500 });
  const ids = [...new Set((alerts ?? []).map((row: any) => Number(row.id_estudiante)))];
  const { data: students, error: studentsError } = ids.length
    ? await admin.schema("oltp_resiliencia").from("estudiante")
      .select("id_estudiante,codigo_universitario,nombre_visible,ciclo_academico,turno")
      .in("id_estudiante", ids).eq("activo", true).like("codigo_universitario", "DEMO-%")
    : { data: [], error: null };
  if (studentsError) return NextResponse.json({ error: "No se pudo completar la información de los avisos." }, { status: 500 });
  const byId = new Map((students ?? []).map((s: any) => [Number(s.id_estudiante), s]));
  return NextResponse.json({
    alerts: (alerts ?? []).flatMap((row: any) => {
      const student: any = byId.get(Number(row.id_estudiante));
      return student ? [{
        id: Number(row.id_alerta), tipo: row.tipo, creadaEn: row.creada_en,
        estudiante: student.nombre_visible, codigo: student.codigo_universitario,
        ciclo: student.ciclo_academico, turno: student.turno,
      }] : [];
    }),
  });
}

export async function POST() {
  const app = await getApplicationContext();
  if (app.backend === "azure") {
    if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
    if (app.profile.rol !== "estudiante" || !app.profile.id_estudiante || app.profile.isDemo !== true) {
      return NextResponse.json({ error: "Solo un estudiante sintético puede solicitar contacto." }, { status: 403 });
    }
    try {
      const alertResult = await createAzureStudentAlert(app.pool, app.profile.id_estudiante, "solicitud_contacto");
      if (!alertResult.saved) {
        return NextResponse.json({ error: "No se encontró una asignación activa para registrar el aviso. Contacta directamente con tu servicio de atención." }, { status: 409 });
      }
      if (!alertResult.created) {
        return NextResponse.json({
          ok: true,
          message: "Ya existe una solicitud pendiente reciente. No se envió un correo duplicado.",
          emailStatus: "duplicate",
        });
      }
      let therapistEmailStatus: Awaited<ReturnType<typeof sendEmailJsTestNotification>> = "not_configured";
      let studentEmailStatus: Awaited<ReturnType<typeof sendEmailJsTestNotification>> = "not_configured";
      let emailStatus: Awaited<ReturnType<typeof sendEmailJsTestNotification>> | "partial" = "not_configured";
      try {
        const contact = await app.pool.request()
          .input("studentId", sql.Int, app.profile.id_estudiante)
          .input("today", sql.Date, new Date(todayInPeru() + "T12:00:00.000Z"))
          .query<{ estudiante: string; codigo: string; terapeuta: string }>([
            "SELECT TOP (1) e.nombre AS estudiante, e.codigo_universitario AS codigo,",
            "t.nombre AS terapeuta",
            "FROM oltp_resiliencia.terapeuta_estudiante AS a",
            "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = a.id_estudiante",
            "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta = a.id_terapeuta",
            "WHERE a.id_estudiante = @studentId AND a.activo = 1",
            "AND a.fecha_inicio <= @today AND (a.fecha_fin IS NULL OR a.fecha_fin >= @today)",
            "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
            "AND t.activo = 1 AND t.codigo_terapeuta LIKE 'SYN-TER-%'",
            "ORDER BY a.fecha_inicio DESC;",
          ].join(" "));
        const assigned = contact.recordset[0];
        if (assigned) {
          const [therapistStatus, studentStatus] = await Promise.all([
            sendEmailJsTestNotification({
              subject: "Nueva solicitud de contacto · ResiliaUNT",
              title: "Nueva solicitud de contacto",
              message: `El estudiante sintético ${assigned.estudiante} (${assigned.codigo}) ha solicitado contacto con su terapeuta asignado, ${assigned.terapeuta}. Ingresa a ResiliaUNT y consulta «Avisos de seguimiento» en Nexo. Este correo de prueba no contiene el mensaje escrito por el estudiante.`,
              notification_type: "solicitud_contacto_terapeuta",
            }),
            sendEmailJsTestNotification({
              subject: "Confirmación de solicitud de contacto · ResiliaUNT",
              title: "Hemos recibido tu solicitud",
              message: `Hola ${assigned.estudiante},\n\nHemos recibido tu solicitud de contacto con ${assigned.terapeuta}. Tu solicitud quedó registrada en ResiliaUNT para que tu terapeuta asignado pueda revisarla desde Nexo, en «Avisos de seguimiento».\n\nEste es un correo automático de confirmación enviado al buzón de pruebas.`,
              notification_type: "solicitud_contacto_estudiante",
            }),
          ]);
          therapistEmailStatus = therapistStatus;
          studentEmailStatus = studentStatus;
          const sentCount = [therapistStatus, studentStatus].filter((status) => status === "sent").length;
          emailStatus = sentCount === 2
            ? "sent"
            : sentCount === 1
              ? "partial"
              : therapistStatus === "not_configured" && studentStatus === "not_configured"
                ? "not_configured"
                : therapistStatus === "invalid_test_recipient" && studentStatus === "invalid_test_recipient"
                  ? "invalid_test_recipient"
                  : "failed";
        } else {
          emailStatus = "failed";
          therapistEmailStatus = "failed";
          studentEmailStatus = "failed";
        }
      } catch (emailError) {
        // Email delivery is secondary: the saved in-app alert remains successful.
        console.error("No se pudieron preparar los correos de prueba de solicitud de contacto:", emailError instanceof Error ? emailError.name : "unknown_error");
        emailStatus = "failed";
        therapistEmailStatus = "failed";
        studentEmailStatus = "failed";
      }

      const message = emailStatus === "sent"
        ? "Aviso registrado en Nexo. Se enviaron dos correos de prueba al mismo buzón: notificación al terapeuta y confirmación al estudiante."
        : emailStatus === "partial"
          ? "Aviso registrado en Nexo. Solo se pudo enviar uno de los dos correos de prueba."
          : emailStatus === "not_configured"
            ? "Aviso registrado en Nexo. El envío de correos todavía no está configurado."
            : emailStatus === "invalid_test_recipient"
              ? "Aviso registrado en Nexo, pero el correo de prueba configurado no es válido."
              : "Aviso registrado en Nexo, pero no se pudieron enviar los correos de prueba.";
      return NextResponse.json({
        ok: true,
        message,
        emailStatus,
        therapistEmailStatus,
        studentEmailStatus,
      });
    } catch (error) {
      console.error("No se pudo registrar la solicitud de contacto en Azure SQL:", error);
      return NextResponse.json({
        error: "El registro de avisos de Azure requiere instalar database/azure-sql/012_chatbot_alertas.sql en ResiliaUNT_DB.",
        storageMigrationRequired: true,
      }, { status: 503 });
    }
  }

  const { user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "estudiante" || !profile.id_estudiante) {
    return NextResponse.json({ error: "Solo un estudiante puede solicitar contacto." }, { status: 403 });
  }
  const admin = createSupabaseAdminClient() as any;
  const { data: student, error } = await admin.schema("oltp_resiliencia").from("estudiante")
    .select("id_estudiante,codigo_universitario,activo")
    .eq("id_estudiante", profile.id_estudiante).eq("activo", true)
    .like("codigo_universitario", "DEMO-%").maybeSingle();
  if (error || !student) return NextResponse.json({ error: "El perfil no está habilitado para esta acción." }, { status: 403 });

  const created = await createStudentAlert(admin, profile.id_estudiante, "solicitud_contacto");
  if (!created) {
    return NextResponse.json({ error: "No se encontró una asignación activa para registrar el aviso. Contacta directamente con tu servicio de atención." }, { status: 409 });
  }
  return NextResponse.json({ ok: true, message: "Aviso registrado en el panel del profesional asignado." });
}

const patchSchema = z.object({ id: z.number().int().positive() });

export async function PATCH(request: Request) {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Aviso inválido." }, { status: 400 });

  const app = await getApplicationContext();
  if (app.backend === "azure") {
    if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
    if (app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta || app.profile.isDemo !== true) {
      return NextResponse.json({ error: "Solo el terapeuta asignado puede actualizar avisos." }, { status: 403 });
    }
    try {
      const notificationContext = await getAzureAlertNotificationContext(
        app.pool,
        app.profile.id_terapeuta,
        parsed.data.id,
      );
      const updated = await markAzureAlertAttended(app.pool, app.profile.id_terapeuta, parsed.data.id);
      if (!updated) return NextResponse.json({ error: "Aviso no encontrado en tu cartera." }, { status: 404 });

      let studentEmailStatus: Awaited<ReturnType<typeof sendEmailJsTestNotification>> = "not_configured";
      if (notificationContext) {
        studentEmailStatus = await sendEmailJsTestNotification({
          subject: "Actualización de solicitud de contacto · ResiliaUNT",
          title: "Actualización de tu solicitud",
          message: `Hola ${notificationContext.estudiante},\n\nEl aviso de tu solicitud de contacto con ${notificationContext.terapeuta} fue marcado como atendido en ResiliaUNT. Esto actualiza el estado del aviso en el sistema; no significa por sí solo que ya se haya realizado una sesión. Si necesitas coordinar una conversación, utiliza los canales de atención de la Sala de Terapia de la UNT.\n\nEste es un correo automático de prueba.`,
          notification_type: "solicitud_contacto_atendida_estudiante",
        });
      }
      return NextResponse.json({ ok: true, studentEmailStatus });
    } catch (error) {
      console.error("No se pudo actualizar el aviso de chat en Azure SQL:", error);
      return NextResponse.json({
        error: "El registro de avisos de Azure requiere instalar database/azure-sql/012_chatbot_alertas.sql en ResiliaUNT_DB.",
        storageMigrationRequired: true,
      }, { status: 503 });
    }
  }

  const { user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "terapeuta" || !profile.id_terapeuta) {
    return NextResponse.json({ error: "Solo el terapeuta asignado puede actualizar avisos." }, { status: 403 });
  }

  const admin = createSupabaseAdminClient() as any;
  const { data: therapist } = await admin.schema("oltp_resiliencia").from("terapeuta")
    .select("id_terapeuta").eq("id_terapeuta", profile.id_terapeuta)
    .eq("activo", true).like("codigo_terapeuta", "DEMO-%").maybeSingle();
  if (!therapist) return NextResponse.json({ error: "Perfil profesional no habilitado." }, { status: 403 });

  const { data: targetAlert, error: targetError } = await admin.from("chatbot_alertas")
    .select("id_alerta,id_estudiante").eq("id_alerta", parsed.data.id)
    .eq("id_terapeuta", profile.id_terapeuta).eq("estado", "pendiente").maybeSingle();
  if (targetError || !targetAlert) return NextResponse.json({ error: "Aviso no encontrado en tu cartera." }, { status: 404 });
  const today = todayInPeru();
  const { data: assignment } = await admin.schema("oltp_resiliencia").from("terapeuta_estudiante")
    .select("id_asignacion").eq("id_terapeuta", profile.id_terapeuta)
    .eq("id_estudiante", targetAlert.id_estudiante).eq("activo", true)
    .lte("fecha_inicio", today).or("fecha_fin.is.null,fecha_fin.gte." + today).maybeSingle();
  if (!assignment) return NextResponse.json({ error: "El aviso ya no pertenece a una asignación vigente." }, { status: 403 });

  const { data, error } = await admin.from("chatbot_alertas").update({
    estado: "atendida", atendida_en: new Date().toISOString(),
  }).eq("id_alerta", parsed.data.id).eq("id_terapeuta", profile.id_terapeuta)
    .eq("estado", "pendiente").select("id_alerta").maybeSingle();
  if (error || !data) return NextResponse.json({ error: "No se pudo actualizar el aviso o no pertenece a tu cartera." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

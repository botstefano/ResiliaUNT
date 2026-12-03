# Configuración de correo con EmailJS

ResiliaUNT utiliza EmailJS desde el servidor de Next.js en Render. La clave privada permanece exclusivamente en variables privadas; nunca debe incluirse en el repositorio ni enviarse al navegador.

## Plantilla única

La plantilla activa «ResiliaUNT - Notificación» utiliza estos valores:

- **To Email:** `{{to_email}}`
- **From Name:** `ResiliaUNT` (texto fijo).
- **Subject:** `{{subject}}`
- **Reply To:** vacío.
- **Contenido del correo:** incluye `{{message}}`.

Durante la etapa de datos sintéticos, todas las notificaciones se dirigen a una única bandeja de pruebas mediante `EMAILJS_TEST_RECIPIENT`. Así se pueden comprobar los correos que simulan al terapeuta y al estudiante sin enviar mensajes a los perfiles sintéticos cuyo dominio termina en `.invalid`.

## Correos de contacto entre Brújula y Nexo

Cuando un estudiante sintético solicita contacto, ResiliaUNT envía dos mensajes diferentes al mismo buzón de pruebas:

1. **Notificación al terapeuta:** identifica al estudiante y al terapeuta asignado e indica revisar Nexo → Avisos de seguimiento.
2. **Confirmación al estudiante:** confirma que la solicitud quedó registrada y que el terapeuta asignado podrá revisarla en Nexo.

Cuando el terapeuta marca el aviso como atendido, ResiliaUNT envía una actualización dirigida al rol de estudiante simulado. El texto aclara que se actualizó el estado administrativo del aviso y que esto, por sí solo, no confirma que se haya realizado una sesión.

El sistema no envía el texto escrito por el estudiante en la conversación ni información sensible del caso.

## Notificaciones automáticas del estudiante

El flujo programado utiliza GitHub Actions como disparador horario y llama a una ruta protegida de la aplicación ya desplegada en Render. Se evita crear un Cron Job adicional de Render. Todas las horas se interpretan en `America/Lima`; la ruta realiza la conversión desde UTC.

Para evitar saturar la única bandeja de pruebas, las notificaciones programadas simulan **un solo estudiante sintético**. El perfil se selecciona mediante `EMAILJS_TEST_STUDENT_CODE`; si no se define, se utiliza `SYN-2026-001`.

| Notificación | Condición | Contenido |
|---|---|---|
| Recordatorio de sesión | Aproximadamente 24 horas antes de una sesión `Programada` (ventana de 23 a 25 horas) | Fecha, hora peruana, terapeuta, modalidad y sala. |
| Recordatorio de registro diario | Cada día entre las 20:00 y 21:00, si no existe un registro del día | Invitación amable a completar el registro diario. |
| Resumen semanal | Lunes entre las 09:00 y 10:00 | Días registrados, hábitos, metas marcadas como cumplidas, metas próximas y próxima sesión. |
| Recordatorio de meta | Cada día entre las 09:00 y 10:00, cuando existe una meta activa con fecha objetivo en los próximos tres días y aún no aparece como cumplida | Aviso para revisar la meta en el portal, sin incluir su descripción personal. |

El resumen es descriptivo. No incluye puntajes de resiliencia, pensamientos intrusivos, información clínica ni contenido de conversaciones.

### Idempotencia

La migración `database/azure-sql/013_email_notificaciones.sql` crea `oltp_resiliencia.email_notificacion_log`. Antes de enviar, la aplicación reclama una clave única de evento; después registra `Enviado` o `Error`. Los reintentos no vuelven a enviar eventos ya marcados como enviados. La tabla guarda únicamente metadatos técnicos de envío, no el texto del correo.

### Activación del programador

1. Ejecutar `013_email_notificaciones.sql` en `ResiliaUNT_DB`, después de `012_chatbot_alertas.sql`.
2. En el servicio web de Render, agregar la variable privada `RESILIAUNT_CRON_SECRET` con un secreto aleatorio propio de al menos 32 caracteres.
3. En GitHub, abrir el repositorio `botstefano/ResiliaUNT` → **Settings → Secrets and variables → Actions → New repository secret**. Crear `RESILIAUNT_CRON_SECRET` con exactamente el mismo valor configurado en Render.
4. Verificar que `AZURE_SQL_APP_ENABLED=true` y las variables privadas de EmailJS ya estén configuradas en Render.
5. Integrar el cambio a `main`. El workflow `.github/workflows/notifications.yml` se ejecutará cada hora y también puede iniciarse manualmente desde GitHub Actions.

La ruta `POST /api/cron/notifications` requiere el encabezado `Authorization: Bearer` con el secreto compartido. No acepta llamadas anónimas ni usa las direcciones ficticias como destinatarios.

## Variables privadas de Render

Configurar en el servicio web de Render, sin agregarlas al repositorio:

- `EMAILJS_SERVICE_ID`: identificador del servicio conectado en EmailJS.
- `EMAILJS_TEMPLATE_ID`: identificador de la plantilla «ResiliaUNT - Notificación».
- `EMAILJS_PUBLIC_KEY`: clave pública de EmailJS.
- `EMAILJS_PRIVATE_KEY`: clave privada de EmailJS.
- `EMAILJS_TEST_RECIPIENT`: dirección real controlada por el equipo para recibir todas las notificaciones de prueba.
- `EMAILJS_TEST_STUDENT_CODE`: perfil sintético que simulará al estudiante (opcional; default `SYN-2026-001`).
- `RESILIAUNT_CRON_SECRET`: secreto compartido con el secreto homónimo de GitHub Actions.
- `APP_BASE_URL`: URL pública de ResiliaUNT, por ejemplo `https://resiliaunt.onrender.com`.

El destinatario de prueba debe mantenerse en Render. Nunca se debe usar una dirección `.invalid` como destinatario real.

## Comportamiento ante fallos

La notificación dentro de Azure SQL es independiente del correo electrónico. Si EmailJS no está configurado o falla, el aviso ya guardado en Azure SQL permanece. Las notificaciones programadas fallidas quedan marcadas como `Error` para permitir un reintento posterior.

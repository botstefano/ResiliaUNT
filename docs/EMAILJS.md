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

## Simulación manual de notificaciones al estudiante

Para la presentación, los cuatro tipos de notificación se envían **bajo demanda**, desde el portal profesional. No hay un programador que los ejecute por hora o por día.

1. Iniciar sesión con un perfil sintético de terapeuta.
2. Abrir **Seguimiento** en el portal profesional.
3. En el panel **Notificaciones por correo al estudiante**, pulsar **Enviar 4 correos de prueba**.
4. ResiliaUNT consulta los datos del estudiante sintético asignado y envía los cuatro mensajes al buzón configurado en `EMAILJS_TEST_RECIPIENT`.

Los mensajes de demostración son:

| Correo | Contenido |
|---|---|
| Recordatorio de próxima sesión | Detalles de la próxima sesión programada si existe; de lo contrario, muestra el ejemplo de recordatorio sin inventar una cita. |
| Recordatorio de registro diario | Invitación a completar el seguimiento diario. Se aclara que es una simulación y no implica que falte el registro. |
| Resumen semanal | Días con registros y metas cumplidas durante los últimos siete días, además de metas próximas. |
| Recordatorio de meta | Fecha objetivo de una meta próxima, si existe; de lo contrario, indica dónde revisar las metas. |

El perfil se selecciona mediante `EMAILJS_TEST_STUDENT_CODE`; si no se define, se utiliza `SYN-2026-001`. Para seguridad, solo se acepta un código sintético `SYN-2026-...` y debe estar asignado al terapeuta que ejecuta la simulación.

Cada pulsación envía nuevamente los cuatro mensajes. Se recomienda usar una sola vez durante la presentación. Todos se enrutan a `EMAILJS_TEST_RECIPIENT`; nunca se envían a direcciones sintéticas `.invalid`.

**Estos mensajes demuestran el contenido y el envío de las notificaciones; no constituyen una automatización horaria activa.** No se necesita configurar GitHub Actions, un Cron Job ni un secreto de programación.

La migración `013_email_notificaciones.sql` ya ejecutada se conserva en la base de datos, pero el flujo de demostración manual no depende de la bitácora que crea.

## Variables privadas de Render

Configurar en el servicio web de Render, sin agregarlas al repositorio:

- `EMAILJS_SERVICE_ID`: identificador del servicio conectado en EmailJS.
- `EMAILJS_TEMPLATE_ID`: identificador de la plantilla «ResiliaUNT - Notificación».
- `EMAILJS_PUBLIC_KEY`: clave pública de EmailJS.
- `EMAILJS_PRIVATE_KEY`: clave privada de EmailJS.
- `EMAILJS_TEST_RECIPIENT`: dirección real controlada por el equipo para recibir todas las notificaciones de prueba.
- `EMAILJS_TEST_STUDENT_CODE`: perfil sintético que simulará los correos (opcional; default `SYN-2026-001`).
- `APP_BASE_URL`: URL pública de ResiliaUNT, por ejemplo `https://resiliaunt.onrender.com`.

El destinatario de prueba debe mantenerse en Render. Nunca se debe usar una dirección `.invalid` como destinatario real.

## Comportamiento ante fallos

La notificación dentro de Azure SQL es independiente del correo electrónico. Si EmailJS no está configurado o falla, el aviso ya guardado en Azure SQL permanece. En la simulación manual, la interfaz muestra el estado individual de cada uno de los cuatro intentos para distinguir envíos aceptados y fallidos.

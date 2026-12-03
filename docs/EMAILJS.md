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
3. En el panel **Notificaciones por correo al estudiante**, seleccionar uno de los estudiantes sintéticos de la cartera asignada.
4. Pulsar **Enviar 4 correos de prueba**.
5. ResiliaUNT verifica nuevamente en Azure SQL que el estudiante elegido siga activo y asignado al terapeuta autenticado. Solo después consulta su información y prepara los mensajes.

Los mensajes utilizan el perfil seleccionado, no un código fijo de estudiante:

| Correo | Contenido |
|---|---|
| Recordatorio de próxima sesión | Fecha, hora, terapeuta, sala y modalidad de la siguiente sesión programada si existe. |
| Recordatorio de registro diario | Invitación a actualizar el registro y cantidad de días con actividad durante los últimos siete días. |
| Resumen semanal | Días con registros, metas marcadas como cumplidas y cantidad de metas activas o próximas. |
| Recordatorio de meta | Fecha objetivo más cercana, si existe, y un recuento general de metas activas y próximas. |

Los correos identifican el perfil sintético seleccionado mediante nombre y código universitario, para que sea posible distinguirlos en el buzón de pruebas. Los datos adicionales son resúmenes no clínicos. Se excluyen respuestas de evaluaciones, índices de resiliencia, pensamientos intrusivos, tipo de trauma, notas profesionales, mensajes de chat y descripciones privadas de metas.

Por seguridad, el navegador solo envía el identificador del estudiante seleccionado. El servidor comprueba que pertenezca a la cartera activa del terapeuta y que sea un perfil sintético antes de consultar sus datos. No se permite seleccionar estudiantes de otras carteras ni perfiles no sintéticos.

Todos los mensajes se enrutan a `EMAILJS_TEST_RECIPIENT`; nunca se envían a direcciones sintéticas `.invalid`. Cada pulsación envía nuevamente los cuatro mensajes. El envío es manual: no hay programación automática, GitHub Actions, Cron Job ni secreto de programación.

La migración `013_email_notificaciones.sql` ya ejecutada se conserva en la base de datos, pero el flujo de demostración manual no depende de la bitácora que crea.

## Variables privadas de Render

Configurar en el servicio web de Render, sin agregarlas al repositorio:

- `EMAILJS_SERVICE_ID`: identificador del servicio conectado en EmailJS.
- `EMAILJS_TEMPLATE_ID`: identificador de la plantilla «ResiliaUNT - Notificación».
- `EMAILJS_PUBLIC_KEY`: clave pública de EmailJS.
- `EMAILJS_PRIVATE_KEY`: clave privada de EmailJS.
- `EMAILJS_TEST_RECIPIENT`: dirección real controlada por el equipo para recibir todas las notificaciones de prueba.
- `APP_BASE_URL`: URL pública de ResiliaUNT, por ejemplo `https://resiliaunt.onrender.com`.

Ya no se necesita configurar `EMAILJS_TEST_STUDENT_CODE`: el terapeuta selecciona el perfil desde el panel.

El destinatario de prueba debe mantenerse en Render. Nunca se debe usar una dirección `.invalid` como destinatario real.

## Comportamiento ante fallos

La notificación dentro de Azure SQL es independiente del correo electrónico. Si EmailJS no está configurado o falla, el aviso ya guardado en Azure SQL permanece. En la simulación manual, la interfaz muestra el estado individual de cada uno de los cuatro intentos para distinguir envíos aceptados y fallidos.

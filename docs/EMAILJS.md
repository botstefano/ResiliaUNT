# Configuración de correo con EmailJS

ResiliaUNT utiliza EmailJS desde el servidor de Next.js en Render. La clave privada permanece exclusivamente en las variables de entorno del servicio; no debe incluirse en el repositorio.

## Plantilla única

La plantilla activa «ResiliaUNT - Notificación» utiliza estos valores:

- **To Email:** `{{to_email}}`
- **From Name:** `ResiliaUNT` (texto fijo, no variable).
- **Subject:** `{{subject}}`
- **Reply To:** vacío.
- **Contenido del correo:** incluye `{{message}}`.

Durante la etapa de datos sintéticos, todas las notificaciones se dirigen a una única bandeja de pruebas mediante `EMAILJS_TEST_RECIPIENT`. Así, la misma dirección permite comprobar los correos que simulan al terapeuta y al estudiante, sin enviar mensajes a los perfiles sintéticos cuyo dominio termina en `.invalid`.

## Correos simulados

Cuando un estudiante sintético solicita contacto, ResiliaUNT envía dos mensajes diferentes al mismo buzón de pruebas:

1. **Notificación al terapeuta:** identifica al estudiante y al terapeuta asignado e indica revisar Nexo → Avisos de seguimiento.
2. **Confirmación al estudiante:** confirma que la solicitud quedó registrada y que el terapeuta asignado podrá revisarla en Nexo.

Cuando el terapeuta marca el aviso como atendido, ResiliaUNT envía una tercera clase de mensaje, dirigida al rol de estudiante simulado. El texto aclara que se actualizó el estado administrativo del aviso y que esto, por sí solo, no confirma que se haya realizado una sesión.

El sistema no envía el texto escrito por el estudiante en la conversación ni información sensible del caso.

## Variables privadas de Render

Configurar en el servicio web de Render, sin agregarlas al repositorio:

- `EMAILJS_SERVICE_ID`: identificador del servicio conectado en EmailJS.
- `EMAILJS_TEMPLATE_ID`: identificador de la plantilla «ResiliaUNT - Notificación».
- `EMAILJS_PUBLIC_KEY`: clave pública de EmailJS.
- `EMAILJS_PRIVATE_KEY`: clave privada de EmailJS.
- `EMAILJS_TEST_RECIPIENT`: dirección real controlada por el equipo para recibir todas las notificaciones de prueba.
- `APP_BASE_URL`: URL pública de ResiliaUNT, por ejemplo `https://resiliaunt.onrender.com`.

El destinatario de prueba debe mantenerse en Render. Nunca se debe usar una dirección `.invalid` como destinatario real.

## Comportamiento ante fallos

La notificación dentro de Azure SQL es independiente del correo electrónico. Si EmailJS no está configurado o falla, el aviso permanece guardado en Azure SQL y el portal conserva su funcionamiento.

# Configuración de correo con EmailJS

ResiliaUNT utiliza EmailJS desde el servidor de Next.js en Render. No se llama a EmailJS desde el navegador y la clave privada nunca debe incluirse en el repositorio.

## Plantilla única

Durante la etapa de datos sintéticos se reutiliza una sola plantilla para los avisos del sistema.

Configurar en EmailJS:

- **To Email:** `{{to_email}}`
- **To Name:** `{{to_name}}`
- **Subject:** `{{subject}}`
- **From Name:** `ResiliaUNT`
- **Reply To:** dejar vacío o usar una dirección institucional verificada.

Variables usadas por la aplicación:

- `to_email`
- `to_name`
- `subject`
- `title`
- `message`
- `action_url`
- `action_label`
- `notification_type`
- `app_name`

Ejemplo de contenido HTML para la plantilla:

```html
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1f2937">
  <div style="padding:24px;background:#174c70;color:#fff">
    <p style="margin:0;font-size:13px">ResiliaUNT</p>
    <h1 style="margin:8px 0 0;font-size:22px">{{title}}</h1>
  </div>
  <div style="padding:24px;background:#fff">
    <p>Hola {{to_name}},</p>
    <p>{{message}}</p>
    <p style="margin:24px 0">
      <a href="{{action_url}}" style="background:#174c70;color:#fff;padding:12px 18px;text-decoration:none;border-radius:8px">
        {{action_label}}
      </a>
    </p>
    <p style="font-size:12px;color:#6b7280">
      Este es un aviso automático de ResiliaUNT. No respondas a este correo.
    </p>
  </div>
</div>
```

## Variables privadas de Render

Crear estas variables en el servicio web de Render, sin agregarlas al repositorio:

- `EMAILJS_SERVICE_ID`: identificador del servicio de correo conectado en EmailJS.
- `EMAILJS_TEMPLATE_ID`: identificador de la plantilla anterior.
- `EMAILJS_PUBLIC_KEY`: clave pública de EmailJS.
- `EMAILJS_PRIVATE_KEY`: clave privada de EmailJS.
- `EMAILJS_TEST_RECIPIENT`: una única dirección de correo controlada por el equipo para pruebas.
- `APP_BASE_URL`: URL pública de ResiliaUNT, por ejemplo `https://resiliaunt.onrender.com`.

Habilitar las solicitudes desde aplicaciones no navegador en la configuración de seguridad de EmailJS, según la documentación oficial, y mantener la clave privada solo en Render.

## Límite de la etapa sintética

Los correos de estudiantes y terapeutas generados para pruebas usan el dominio reservado `.invalid`; no son direcciones reales. Por eso la aplicación dirige los avisos de prueba exclusivamente a `EMAILJS_TEST_RECIPIENT`. No se deben cargar direcciones personales reales en los perfiles sintéticos.

El primer evento conectado es la solicitud de contacto del estudiante: se registra el aviso en Azure SQL y, si EmailJS está configurado, se envía un correo de prueba al buzón de prueba. El correo no incluye el texto de la conversación ni detalles psicológicos.

La ausencia de configuración o un fallo de EmailJS no cancela el aviso ya guardado en Azure SQL.

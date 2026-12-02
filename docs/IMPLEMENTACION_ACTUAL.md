# Estado de implementación de ResiliaUNT

**Fecha de actualización: 2 de diciembre de 2026.**

## Resumen ejecutivo

ResiliaUNT está desplegado en Render con Azure SQL habilitado para el acceso de aplicación y el conjunto de identidades sintéticas. El despliegue del commit 5a604612791f5e3bfd39105cb6a7129fe53a6c96 terminó con estado LIVE. La compilación de producción, TypeScript, las pruebas unitarias y ESLint fueron aprobados en CI.

El entorno utiliza datos sintéticos. La disponibilidad del servicio y el resultado de CI están comprobados; el recorrido E2E con las credenciales existentes todavía requiere validación en navegador.

## Arquitectura implementada

- Frontend y backend de aplicación: Next.js 14, React, Tailwind CSS, API Routes y Recharts.
- Alojamiento: Render Web Service.
- Base principal de aplicación: Azure SQL Database, con esquemas oltp_resiliencia, datamart_resiliencia y etl_resiliencia.
- Usuario de aplicación SQL: resilia_api, asociado al rol de mínimo privilegio resilia_api_role.
- Supabase: compatibilidad para sesiones y componentes heredados; no constituye la ruta principal de los nuevos accesos Azure.
- Proveedor de los asistentes: API de Groq desde el backend. Las claves permanecen como variables privadas y no se envían al navegador.

Azure Data Factory no está instalado ni configurado y no forma parte de los componentes desplegados.

## Portales y módulos

### Estudiante

- Indicadores personales y consulta de evolución.
- Registro de múltiples hábitos por estudiante y fecha, sin duplicar los datos diarios de metas y red de apoyo.
- Creación y seguimiento de metas personales.
- Aplicación de BRS-6 y PTGI-21 como instrumentos separados.
- Consulta de sesiones históricas y futuras.
- Solicitud de una sesión adicional al terapeuta asignado.
- Brújula para orientación de navegación y explicación descriptiva de los datos del propio estudiante.

### Terapeuta

- Dashboard analítico con indicadores y tendencias.
- Cartera de estudiantes limitada por asignación vigente.
- Perfil 360 e historial descriptivo del estudiante autorizado.
- Consulta de evaluaciones, hábitos, metas, red de apoyo y sesiones.
- Alertas tempranas operativas para revisión profesional; no son diagnósticos.
- Reportes R1, R2, R3 y R4.
- Nexo para preguntas descriptivas sobre la cartera autorizada.
- Gestión de solicitudes de sesiones adicionales y agenda de citas.

La atención o rechazo de una solicitud adicional no crea una cita automáticamente. La programación confirmada se realiza desde la agenda profesional.

## Indicadores e instrumentos

Los cuatro KPI oficiales son:
1. Resiliencia: media BRS-6 con inversión de los ítems 2, 4 y 6, escala 1–5.
2. Pensamientos intrusivos: promedio diario con período de referencia explícito.
3. Cumplimiento de metas: cumplidas / (cumplidas + pendientes) × 100.
4. Interacciones sociales: promedio de interacciones registradas; el apoyo percibido se presenta como medida complementaria.

PTGI-21 es una medida complementaria independiente de 21 ítems y puntaje global 0–105. No se combina con BRS-6 ni se presenta como diagnóstico. Los hábitos se tratan como variables explicativas descriptivas, sin inferir causalidad o efectividad.

## Modelo dimensional y validación de datos

El DataMart utiliza nueve dimensiones y siete tablas de hechos:
- fact_evaluacion_clinica
- fact_sesion_terapia
- fact_registro_habitos
- fact_metas
- fact_red_apoyo
- fact_evaluacion_resiliencia
- fact_crecimiento_postraumatico

La separación de granos evita multiplicar conteos al cruzar hábitos, metas, evaluaciones y red de apoyo.

La validación SQL disponible confirmó:
- 2,400 filas de evaluaciones clínicas;
- 2,400 sesiones históricas realizadas;
- 24,066 hechos de hábitos;
- 24,065 hechos de metas;
- 24,065 hechos de red de apoyo;
- 800 evaluaciones BRS válidas;
- 60 evaluaciones PTGI-21 válidas;
- 24 comprobaciones de integridad referencial sin filas huérfanas;
- 200 estudiantes sintéticos activos y 3 terapeutas sintéticos activos;
- una próxima sesión programada por cada estudiante.

Los datos son ficticios y sirven para validar el funcionamiento del software, no para estimar indicadores de estudiantes reales.

## ETL

El procedimiento etl_resiliencia.usp_cargar_datamart_resiliencia está instalado y fue ejecutado en Azure SQL. La ejecución registrada más reciente indicó estado OK y cero filas rechazadas. El DataMart fue contrastado con las siete fuentes OLTP.

El ETL se ejecuta desde SQL Server. La automatización con Azure Data Factory sigue pendiente y no debe describirse como implementada.

## Solicitudes de sesiones

El módulo está desplegado:
- el estudiante consulta sus solicitudes y puede crear una solicitud adicional;
- el backend selecciona el terapeuta con asignación vigente;
- se evita duplicar solicitudes pendientes mediante una transacción serializable;
- el terapeuta solo consulta solicitudes de estudiantes de su cartera vigente;
- puede marcar la solicitud como Atendida o Rechazada;
- la atención de una solicitud no agenda por sí misma una cita.

No se recopila una narración clínica libre para registrar esta solicitud.

## Nexo y Brújula

Los dos asistentes tienen contexto Azure en el backend:
- Nexo consulta información estructurada de la cartera sintética vigente del terapeuta.
- Brújula consulta información estructurada del estudiante autenticado.
- Las respuestas son descriptivas, sin diagnóstico, tratamiento ni decisión clínica.
- No se almacena el texto de las conversaciones en ResiliaUNT.

La persistencia Azure de avisos de contacto requiere la tabla oltp_resiliencia.chatbot_alerta. El script database/azure-sql/012_chatbot_alertas.sql está en el repositorio, pero su ejecución en ResiliaUNT_DB aún no está confirmada. Hasta esa instalación, no se debe afirmar que los avisos del chatbot quedan persistidos en Azure.

## Despliegue y CI

Render está conectado al repositorio botstefano/ResiliaUNT, rama main, con despliegue automático por commit. El despliegue LIVE más reciente corresponde al commit 5a604612791f5e3bfd39105cb6a7129fe53a6c96.

El workflow de GitHub Actions verifica:
- instalación de dependencias;
- TypeScript;
- pruebas unitarias;
- ESLint;
- build de producción.

La instancia de Render arrancó correctamente y Next.js informó que estaba lista. No se registraron solicitudes HTTP en los logs de Render desde el despliegue durante la comprobación, por lo que no se debe presentar ese chequeo como una prueba de navegación del usuario.

## Pendientes antes de cerrar la validación funcional

1. Ejecutar el script 012 de avisos de chatbot en ResiliaUNT_DB, una vez autorizada la intervención SQL.
2. Realizar login de prueba con una cuenta sintética existente de estudiante y otra de terapeuta.
3. Comprobar en navegador el acceso al portal, los módulos de lectura y las operaciones de escritura de cada perfil.
4. Verificar el alcance de datos: estudiante propio y cartera vigente del terapeuta.
5. Revisar el limitador de intentos de login; actualmente es por instancia y en memoria.
6. Definir y probar un procedimiento de restablecimiento de contraseña Azure si el proyecto lo requiere.

## Límites de uso

El entorno actual es sintético y no se encuentra habilitado para atención real. Antes de incorporar información real se requiere aprobación institucional, revisión de privacidad y seguridad, consentimiento y base legal, retención/eliminación, protocolo de incidentes, accesibilidad y validación profesional de instrumentos y flujos de atención.

Nexo, Brújula y los KPI no reemplazan evaluación ni criterio profesional.

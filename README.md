# ResiliaUNT

Sistema web de inteligencia de negocios para el seguimiento descriptivo de resiliencia psicológica y crecimiento postraumático en estudiantes de Ingeniería de Sistemas de la Universidad Nacional de Trujillo (UNT) que reciben atención en el servicio de terapia considerado por el proyecto.

## Estado de implementación — 2 de diciembre de 2026

La aplicación está desplegada en Render y el acceso de aplicación mediante Azure SQL está habilitado en el servicio de producción sintética.

- Aplicación: https://resiliaunt.onrender.com
- Repositorio: https://github.com/botstefano/ResiliaUNT
- Despliegue verificado: commit 5a604612791f5e3bfd39105cb6a7129fe53a6c96, estado LIVE.
- CI del commit de despliegue: TypeScript, pruebas, ESLint y build de producción aprobados.
- Datos: exclusivamente sintéticos. No se han incorporado registros de estudiantes reales.

La publicación y la compilación están verificadas. La prueba integral de acceso con las cuentas existentes y el recorrido completo de cada portal siguen pendientes de validación en navegador; por ello, este estado no debe interpretarse como autorización para uso clínico o institucional con datos reales.

## Arquitectura desplegada

La aplicación utiliza Next.js 14, React, Tailwind CSS, API Routes y visualizaciones con Recharts. Render aloja el servicio web y Azure SQL Database contiene el OLTP, el DataMart y las credenciales de acceso de las identidades sintéticas.

Azure SQL es la ruta principal para las sesiones que se autentican mediante el login Azure. Supabase se conserva únicamente como compatibilidad para sesiones y componentes heredados; no se debe considerar el backend principal de los nuevos accesos Azure.

La aplicación utiliza el usuario SQL de mínimo privilegio resilia_api. Las credenciales de conexión permanecen como variables privadas del servicio Render y nunca deben agregarse al repositorio.

## Perfiles y módulos

### Portal del estudiante

- Resumen de indicadores personales y evolución disponible.
- Registro diario de hábitos, permitiendo registrar más de un hábito para una misma fecha.
- Metas personales y actualización de su estado.
- Evaluaciones BRS-6 y PTGI-21, separadas como instrumentos distintos.
- Agenda con sesiones históricas y próximas sesiones programadas.
- Solicitud de sesiones adicionales al terapeuta asignado.
- Brújula, asistente de orientación de uso y explicación descriptiva de los datos propios.

### Portal del terapeuta

- Panel analítico y cartera de estudiantes asignados.
- Perfil 360 con información descriptiva autorizada.
- Revisión de evaluaciones e indicadores.
- Avisos operativos y señales de revisión descriptiva, sin diagnóstico automático.
- Reportes R1 a R4: evolución clínica mensual, hábitos e indicadores, metas/red de apoyo y PTGI-21.
- Nexo, asistente de consulta analítica descriptiva de la cartera autorizada.
- Gestión de solicitudes de sesiones adicionales y agenda.

La solicitud adicional no crea automáticamente una cita. El terapeuta puede marcarla como atendida o rechazada; para confirmar una cita debe registrarla en la agenda.

## Indicadores e instrumentos

Los cuatro KPI oficiales se presentan por separado de las variables explicativas:

1. Resiliencia: BRS-6, seis ítems en escala 1–5; los ítems 2, 4 y 6 se invierten antes de calcular el promedio. No se aplican semáforos clínicos.
2. Pensamientos intrusivos: promedio diario en el período consultado, conservando explícitamente el período de referencia. Solo se comparan períodos equivalentes.
3. Cumplimiento de metas: metas cumplidas dividido entre metas cumplidas más pendientes, multiplicado por 100.
4. Interacciones sociales: promedio de interacciones registradas. El nivel percibido de apoyo se presenta como variable complementaria.

PTGI-21 es un instrumento complementario independiente: 21 ítems y puntaje global de 0 a 105. No sustituye a BRS-6, no es un KPI oficial y no se presenta como diagnóstico. Los hábitos son variables explicativas de seguimiento, no un quinto KPI.

Nexo y Brújula no diagnostican, no recomiendan tratamientos, no determinan urgencias clínicas y no sustituyen la atención profesional. Las comparaciones de hábitos son descriptivas y no demuestran causalidad ni efectividad.

## Base de datos y DataMart

La base Azure SQL contiene los esquemas OLTP, DataMart y ETL. El DataMart utiliza nueve dimensiones y siete hechos:

- Hechos: evaluación clínica, sesión de terapia, registro de hábitos, metas, red de apoyo, evaluación de resiliencia BRS y crecimiento postraumático PTGI-21.
- El modelo mantiene granos separados para evitar duplicar conteos al analizar hábitos, metas, red de apoyo y evaluaciones.
- El ETL se ejecuta mediante el procedimiento de carga de DataMart y registra sus ejecuciones.
- El script de validación confirmó correspondencia entre las siete tablas de hechos y sus orígenes y 24 verificaciones de integridad referencial sin huérfanos.

Última validación disponible: 2,400 evaluaciones clínicas, 2,400 sesiones históricas, 24,066 registros de hábitos, 24,065 hechos de metas, 24,065 hechos de red de apoyo, 800 evaluaciones BRS y 60 evaluaciones PTGI-21. Estos registros son sintéticos y sirven para probar el flujo y los cálculos; no representan resultados de la población universitaria.

También se encuentra cargada una agenda sintética con próximas sesiones para los 200 estudiantes. Las sesiones futuras conservan el estado Programada y no se contabilizan como sesiones realizadas.

## Identidades sintéticas y autenticación

La base conserva 200 perfiles de estudiante y 3 perfiles de terapeuta, todos sintéticos. Las credenciales sintéticas ya aprovisionadas se deben conservar.

El login Azure consulta el procedimiento autorizado de credenciales y verifica hashes scrypt. La sesión se firma en el servidor y el perfil activo se vuelve a comprobar contra Azure SQL en las solicitudes protegidas. Las cookies de sesión son HttpOnly, Secure en producción, SameSite=Lax y tienen una duración de cuatro horas.

El acceso por /demo es un flujo distinto de demostración y no equivale al login normal con credenciales Azure. No regenerar cuentas, no volver a aprovisionar contraseñas y no ejecutar scripts de reparación o de carga como parte de una prueba ordinaria.

## Instalación SQL y operación

Los scripts Azure se encuentran en database/azure-sql. Los scripts 001 a 011 ya forman parte de la instalación existente y no deben ejecutarse nuevamente sin una necesidad concreta y una revisión previa.

Queda una intervención SQL pendiente para habilitar la persistencia de avisos de Nexo y Brújula: database/azure-sql/012_chatbot_alertas.sql. El código web ya contempla esa tabla; sin embargo, la instalación de la tabla en ResiliaUNT_DB todavía no está confirmada. No ejecutar de nuevo la generación sintética ni el ETL para instalar este módulo.

Azure Data Factory no está desplegado ni configurado. La carga ETL que ya está validada se ejecuta desde SQL Server; ADF queda como posible automatización posterior y no debe documentarse como servicio implementado.

## Documentación

- docs/IMPLEMENTACION_ACTUAL.md: módulos implementados, pruebas y pendientes.
- docs/AZURE_SQL_AUTHENTICATION.md: login Azure, sesión y limitaciones actuales.
- docs/AZURE_SQL_CONEXION.md: configuración de Render y conectividad con Azure SQL.
- docs/CHATBOTS.md: Nexo, Brújula y tabla de avisos pendiente.
- database/azure-sql/README.md: orden y propósito de los scripts SQL.
- docs/GUIA_SUPABASE_RENDER.md: nota de compatibilidad del backend heredado Supabase.

## Límites antes de un uso real

La instalación actual está limitada a datos sintéticos. Antes de incorporar información real se requiere revisión institucional de privacidad y seguridad, consentimiento y base legal, políticas de retención y eliminación, gestión de incidentes, aprobación profesional de instrumentos y evaluación del protocolo de atención. También se deben completar pruebas E2E de login y permisos con las cuentas sintéticas existentes.

El limitador actual de intentos de login funciona en memoria por instancia; antes de abrir acceso a cuentas reales se requiere un limitador compartido. No existe un flujo de restablecimiento de contraseña Azure para usuarios finales. No se deben recopilar relatos personales ni notas clínicas narrativas en esta versión.

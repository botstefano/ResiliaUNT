# ResiliaUNT — Azure SQL Database Foundation

Esta carpeta contiene el primer paquete SQL para construir el OLTP y DataMart de Azure SQL de acuerdo con **Informe_ResiliaUNT_enfoque_dimensional_final2.docx**.

## Recursos Azure existentes

- Servidor lógico: `sql-resiliaunt1.database.windows.net`
- Base de datos: `ResiliaUNT_DB`
- Región: Chile Central
- Cómputo: General Purpose / Serverless / Gen5 / 1 vCore máximo
- Almacenamiento máximo configurado: 10 GB
- Pausa automática: 1 hora
- Firewall: reglas de salida de Render Oregon ya registradas

## Orden de ejecución

Ejecutar cada archivo en la base **ResiliaUNT_DB**, no en `master`, con SSMS, Azure Data Studio o un cliente SQL que soporte el separador de lote `GO`.

| Orden | Archivo | Propósito |
|---:|---|---|
| 1 | `001_oltp.sql` | Esquema operacional 3FN en `oltp_resiliencia` |
| 2 | `002_datamart.sql` | 9 dimensiones y 7 tablas de hechos en `datamart_resiliencia` |
| 3 | `003_seed_sintetico.sql` | 200 estudiantes, 3 terapeutas, 3 salas, tres hábitos y eventos sintéticos variados |
| 4 | `004_etl_resiliencia.sql` | Auditoría ETL, cálculo de BRS/PTGI y procedimiento de carga con MERGE/SCD2 |
| 5 | `005_vistas_analiticas.sql` | KPIs y vistas lógicas para reportes |
| 6 | `006_validaciones.sql` | Conteos, completitud psicométrica, integridad y KPI |
| 7 | `007_seguridad_api.sql` | Roles SQL de mínimo privilegio, vistas sin hashes y permisos de ETL |
| 8 | `008_app_backend.sql` | Asignaciones profesionales, metas personales y extensión operativa del OLTP |
| 9 | `009_reparacion_calidad_sinteticos.sql` | Reparación de una cohorte generada con la semilla anterior; alinea registros y refresca DataMart |
| 10 | `010_agenda_sintetica_futura.sql` | Incorpora próximas sesiones sintéticas para estudiantes que aún no tienen una cita futura; conserva el historial y no refresca el DataMart |
| 11 | `011_habitos_multiples_por_dia.sql` | Crea el detalle normalizado de hábitos, migra el registro diario existente y conserva metas/apoyo en su grano diario |
| 12 | `012_chatbot_alertas.sql` | Registra solicitudes de contacto y otros avisos operativos de Brújula/Nexo |
| 13 | `013_email_notificaciones.sql` | Bitácora idempotente de confirmaciones, recordatorios y resúmenes enviados por EmailJS |

Los archivos contienen instrucciones `GO`; no deben pegarse como una sola instrucción T-SQL en herramientas que no reconozcan ese separador. En ese caso, ejecutar los lotes por separado.

**Instalación actual:** los scripts `008_app_backend.sql` y `009_reparacion_calidad_sinteticos.sql` se ejecutan después de los siete scripts base. En una base ya instalada con la semilla anterior, ejecutar `009` una sola vez para reparar nombres repetidos, hábitos, contactos, metas, salas, asignación de terapeuta en eventos y fechas de sesión. El script preserva contraseñas, correos, códigos y filas de asignación.

**Carga del DataMart:** después de instalar `004_etl_resiliencia.sql` y `005_vistas_analiticas.sql`, ejecutar una vez:

```sql
EXEC etl_resiliencia.usp_cargar_datamart_resiliencia;
```

Luego ejecutar `006_validaciones.sql`, `007_seguridad_api.sql` y `008_app_backend.sql`. Para una cohorte creada antes de corregir la semilla, ejecutar después `009_reparacion_calidad_sinteticos.sql`; este último invoca el ETL una vez para actualizar las siete tablas de hechos. El ETL no vuelve a generar ni duplica la carga OLTP sintética.

**Agenda futura:** después de verificar el historial con `009`, se puede ejecutar `010_agenda_sintetica_futura.sql` para crear una cita futura por estudiante sintético que aún no tenga una. Es idempotente, conserva las sesiones anteriores, distribuye citas en días laborables y franjas de 50 minutos, y valida conflictos de terapeuta/sala/estudiante. Las sesiones `Programada` no se contabilizan en `fact_sesion_terapia`; por eso `010` no ejecuta el ETL.

**Varios hábitos por día:** ejecutar `011_habitos_multiples_por_dia.sql` después de `009` (y de `010`, si se instaló). El script crea `oltp_resiliencia.registro_habito` con unicidad por estudiante + fecha + hábito y copia los hábitos históricos desde `registro_diario` sin borrar el origen. Después, volver a ejecutar `004_etl_resiliencia.sql` para actualizar la definición del procedimiento ETL y ejecutar una vez `EXEC etl_resiliencia.usp_cargar_datamart_resiliencia;` para reconstruir los hechos. La tabla `registro_diario` permanece con una fila diaria para no duplicar metas ni interacciones sociales; la tabla nueva es el detalle de uno o varios hábitos del mismo día. Cada hábito se puede actualizar sin sustituir a los demás.

## Qué crea la carga sintética

El generador usa un horizonte de 12 meses completos, crea combinaciones variadas y reproducibles de nombres, reparte los hábitos y vincula evaluaciones y sesiones con el terapeuta asignado. Aborta la transacción si no se cumplen los controles de cohorte (200 estudiantes, 2.400 combinaciones estudiante-mes y entre 5 y 15 registros por mes):
- 200 estudiantes con nombres ficticios y correos terminados en `.invalid`.
- 3 terapeutas ficticios.
- 3 salas: Individual, Grupal y Virtual.
- 3 hábitos de prueba: Meditación, Ejercicio y Red de apoyo.
- 1 evaluación clínica por estudiante/mes.
- 1 sesión realizada por estudiante/mes.
- Entre 5 y 15 registros de hábito por estudiante/mes.
- Una categoría de meta por registro diario.
- Aplicaciones BRS de prueba trimestrales y un subconjunto PTGI-21.

Los ítems BRS/PTGI son valores generados aleatoriamente para probar cálculo, validaciones y visualizaciones. **No representan respuestas reales, consentimiento real, diagnósticos ni estimaciones de la población UNT.** El instrumento está etiquetado como `SYNTHETIC-TEST-ONLY`.

## Credenciales sintéticas y usuario de aplicación

El generador no inserta contraseñas ni hashes. El backend aprovisiona contraseñas únicas de prueba, calcula hashes `scrypt` y conserva únicamente `password_hash`. Las contraseñas iniciales se entregan mediante un CSV local privado, nunca en GitHub ni en el chat.

Cuando se ejecuta `009_reparacion_calidad_sinteticos.sql`, los nombres del OLTP cambian para corregir la cohorte. Para mantener actualizados los nombres de presentación del CSV sin alterar las contraseñas, existe `scripts/refresh-synthetic-credential-names.mjs`: recibe la ruta del CSV privado, consulta las vistas de cuentas mediante `resilia_api`, valida las 203 identidades y actualiza únicamente la columna `nombre`. Cierra Excel u otro programa que tenga abierto el CSV antes de ejecutar la utilidad. No imprime el contenido ni regenera contraseñas.

El archivo `007_seguridad_api.sql` crea los roles `resilia_api_role` y `resilia_etl_role`, además de vistas administrativas que no muestran hashes y procedimientos para crear/actualizar perfiles sin dar acceso directo a las columnas restringidas. Después de ejecutar ese script, debe crearse el usuario contenido `resilia_api` con una contraseña privada y agregarse a `resilia_api_role`. No se debe utilizar `resilia_admin` como usuario permanente de la aplicación. Los secretos no se guardan en GitHub ni se comparten por chat.

## Avisos operativos de Nexo y Brújula

El script \`012_chatbot_alertas.sql\` crea \`oltp_resiliencia.chatbot_alerta\`, una tabla independiente de los registros clínicos. Guarda únicamente el estudiante, el terapeuta asignado, el tipo de aviso, el estado y marcas de tiempo; no almacena mensajes ni texto libre.

- Ejecutarlo una sola vez en \`ResiliaUNT_DB\`, después de que exista \`resilia_api_role\` mediante el script 007.
- Concede a \`resilia_api_role\` los permisos de lectura, inserción y actualización sobre esa tabla.
- No crea cuentas, no modifica contraseñas, no regenera datos sintéticos y no requiere volver a cargar el DataMart.
- Las rutas API comprueban que el estudiante y terapeuta estén activos y que exista una asignación vigente antes de registrar o mostrar un aviso.

La integración web puede desplegarse antes de ejecutar este script. Hasta instalar la tabla, las conversaciones ordinarias de Nexo/Brújula pueden consultar Azure; las operaciones de avisos mostrarán que falta esta instalación.

## Reglas analíticas respetadas

- BRS (6 ítems; 2, 4 y 6 invertidos) genera KPI 1 en escala 1–5, sin semáforo clínico.
- Pensamientos intrusivos se conservan junto con su período de referencia; comparar períodos equivalentes.
- Metas = cumplidas / (cumplidas + pendientes) × 100.
- KPI 4 = promedio de interacciones sociales. El nivel percibido de apoyo es complementario.
- PTGI-21 = puntaje global 0–105, separado de BRS; sin subescalas ni semáforo.
- Cada hecho mantiene su grano. No unir hechos de hábitos, metas y red directamente sin agregarlos primero.
- `tipo_trauma` permanece en OLTP y no se replica al DataMart.
- `dim_estudiante` conserva versiones SCD tipo 2 con vigencia diaria.

## ETL y Azure Data Factory

El procedimiento `etl_resiliencia.usp_cargar_datamart_resiliencia` realiza una recarga transaccional completa de los hechos, apropiada para la cohorte sintética. También registra inicio, fin, estado y conteos en `etl_resiliencia.ejecucion`.

**Azure Data Factory todavía no está creado ni configurado por estos scripts.** Una vez validada la ejecución SQL, ADF se configura con Linked Services/secretos y una actividad Stored Procedure que invoque el procedimiento anterior. Para operación se recomienda carga incremental con marca de agua y auditoría.

## Seguridad y alcance

- No ejecutar el generador sintético en datos reales.
- No compartir la contraseña administrativa de Azure SQL en chats, repositorios o archivos.
- No agregar valores secretos a GitHub. Las cadenas de conexión deben permanecer en variables privadas del backend.
- Las rutas de aplicación incorporan autenticación Azure SQL para perfiles sintéticos, manteniendo el modo Supabase como alternativa de transición.
- Los permisos SQL no sustituyen la autorización por rol y estudiante en el backend. Antes de usar datos no sintéticos se debe implementar y probar el filtrado por identidad/perfil en cada API; no exponer consultas irrestrictas del DataMart al navegador.
- Ejecutar primero en `ResiliaUNT_DB` y validar los resultados antes de activar cualquier migración del backend.

## Notificaciones automáticas por correo del estudiante

El script `013_email_notificaciones.sql` crea `oltp_resiliencia.email_notificacion_log`. Debe ejecutarse después de `012_chatbot_alertas.sql` y no requiere recargar el DataMart. Guarda únicamente la clave del evento, estudiante, tipo, estado de envío e intentos; no almacena destinatarios, contenido del correo ni información clínica.

La bitácora evita repetir una notificación que ya figura como enviada y permite reintentar eventos cuyo estado quedó en error. La aplicación usa esta tabla desde una ruta protegida invocada por GitHub Actions. En la etapa sintética, se procesa un único perfil de prueba (por defecto `SYN-2026-001`) y todos los mensajes llegan exclusivamente a `EMAILJS_TEST_RECIPIENT`; nunca se envían a correos `.invalid`.

La ejecución programada contempla:
- Recordatorio de sesión aproximadamente 24 horas antes de una sesión `Programada`.
- Recordatorio diario si no existe registro para la fecha local.
- Resumen de seguimiento cada lunes con conteos descriptivos de registros, hábitos, metas y próxima sesión.
- Recordatorio cuando una meta activa tiene fecha objetivo dentro de los próximos tres días.

El flujo requiere que Azure SQL esté habilitado, que EmailJS esté configurado en Render y que el secreto `RESILIAUNT_CRON_SECRET` exista como variable privada en Render y como secreto homónimo en GitHub Actions. No crea un Cron Job adicional de Render.

# Conexión de ResiliaUNT con Azure SQL desde Render

## Estado actual — 2 de diciembre de 2026

La aplicación web está desplegada en Render y Azure SQL está habilitado como backend principal para las sesiones autenticadas por el login Azure.

- Servicio Render: resiliaunt
- URL: https://resiliaunt.onrender.com
- Repositorio: botstefano/ResiliaUNT, rama main
- Servidor lógico Azure SQL: sql-resiliaunt1.database.windows.net
- Base de datos: ResiliaUNT_DB
- Usuario de aplicación: resilia_api
- Rol SQL de aplicación: resilia_api_role

La contraseña y demás secretos permanecen únicamente en las variables privadas de Render. No deben copiarse a GitHub, documentos, logs ni conversaciones.

## Variables privadas de aplicación

El servicio utiliza las variables privadas de servidor:
- AZURE_SQL_APP_ENABLED
- AZURE_SQL_SERVER
- AZURE_SQL_PORT
- AZURE_SQL_DATABASE
- AZURE_SQL_USER
- AZURE_SQL_PASSWORD
- AZURE_SQL_ENCRYPT
- AZURE_SQL_TRUST_SERVER_CERTIFICATE
- DEMO_SESSION_SECRET
- AZURE_SQL_HEALTH_TOKEN

El acceso de aplicación Azure está habilitado en el servicio Render. No cambiar AZURE_SQL_APP_ENABLED a false como parte de una prueba ordinaria. Tampoco reemplazar las variables existentes ni usar el formulario de reemplazo total de variables de entorno.

Las variables AZURE_SQL_PASSWORD, DEMO_SESSION_SECRET y AZURE_SQL_HEALTH_TOKEN son secretos privados. Nunca se deben imprimir ni transmitir.

## Conexión y permisos

Render conecta a Azure SQL Database mediante el usuario SQL resilia_api y su rol resilia_api_role. El servicio no debe utilizar la cuenta administrativa del servidor como identidad permanente de aplicación.

Las API Routes usan conexiones desde el backend. Las credenciales SQL no se entregan al navegador. La autorización funcional se verifica en el servidor mediante el perfil de sesión, el rol y la asignación terapeuta-estudiante vigente.

## Capacidad y coste

La base está configurada como Azure SQL Database Serverless con un máximo de 1 vCore y pausa automática tras una hora de inactividad. Los primeros accesos después de una pausa pueden tardar más mientras se reanuda la capacidad.

El servicio Render utiliza el plan Free y una instancia. La aplicación usa conexiones limitadas y libera conexiones inactivas para favorecer la pausa automática de Azure SQL. El plan Free puede suspender temporalmente la instancia web por inactividad; esto no implica que el código haya dejado de estar desplegado.

## Scripts SQL y estado

Los scripts de instalación están en database/azure-sql. Los scripts 001 a 011 y el ETL forman parte de la instalación existente y sus resultados de validación están documentados en database/azure-sql/README.md y docs/IMPLEMENTACION_ACTUAL.md.

No volver a ejecutar los scripts de generación, reparación, agenda, extensión de hábitos ni el ETL durante una prueba de login. No regenerar las cuentas ni modificar las contraseñas ya creadas.

La única intervención SQL que queda pendiente para habilitar persistencia Azure de avisos de Nexo y Brújula es database/azure-sql/012_chatbot_alertas.sql. Su ejecución crea una tabla de avisos operativos y sus índices/permisos; no vuelve a generar la cohorte ni a reconstruir el DataMart.

## Azure Data Factory

Azure Data Factory no está desplegado ni configurado. Actualmente, la carga de DataMart se ejecuta mediante el procedimiento SQL de ETL. ADF puede añadirse posteriormente si se requiere orquestación programada, pero no forma parte del servicio ya publicado.

## Pruebas y estado

El despliegue Render del commit 5a604612791f5e3bfd39105cb6a7129fe53a6c96 está en estado LIVE. La compilación de producción finalizó con éxito y la instancia informó que Next.js estaba lista.

La validación SQL confirmó conteos de origen/destino e integridad referencial para los siete hechos del DataMart. La prueba E2E con las cuentas existentes de estudiante y terapeuta todavía debe completarse en navegador.

No usar el estado LIVE como evidencia de que el login ya fue probado con cada perfil. La publicación del código, la conectividad SQL, la validación de datos y la prueba funcional de usuario son controles diferentes.

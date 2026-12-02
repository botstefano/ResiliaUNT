# Autenticación de ResiliaUNT con Azure SQL

## Estado

Esta integración se incorpora primero en una rama y no activa por sí sola el backend de Azure en Render.

- \`AZURE_SQL_APP_ENABLED=false\` mantiene el inicio de sesión actual.
- Al activar Azure, el formulario normal usa \`/api/auth/azure-login\`.
- Las consultas de credenciales se realizan mediante \`oltp_resiliencia.usp_obtener_credencial\`; la aplicación no recibe permiso SELECT directo sobre \`password_hash\`.
- Las sesiones son cookies \`HttpOnly\`, \`Secure\` en producción, \`SameSite=Lax\`, con caducidad de cuatro horas. En cada solicitud el backend vuelve a comprobar que el perfil existe y sigue activo.
- El selector \`/demo\` continúa siendo un acceso distinto para demostración.

## Contraseñas sintéticas

El generador SQL no asigna contraseñas. Las 200 cuentas de estudiantes y las 3 cuentas de terapeutas quedan con \`password_hash\` vacío hasta ejecutar el proceso de provisión.

El script \`scripts/provision-synthetic-credentials.mjs\`:

1. Se conecta usando \`resilia_api\`, no \`resilia_admin\`.
2. Verifica que existen exactamente 200 estudiantes y 3 terapeutas sintéticos activos.
3. Consulta cada cuenta mediante el procedimiento autorizado y solo asigna contraseña si el hash está vacío. No reemplaza hashes existentes.
4. Genera una contraseña aleatoria única por cuenta y guarda un hash scrypt versionado en SQL.
5. Exporta las contraseñas iniciales a \`.private/resiliaunt-credenciales-sinteticas-*.csv\`. La carpeta está excluida de Git.

Las contraseñas no aparecen en la consola, en el código ni en GitHub. Conserva el CSV fuera del repositorio, distribuye las credenciales de forma privada y elimina el archivo cuando ya no lo necesites. Las direcciones \`@demo.invalid\` son identidades ficticias y no reciben correos.

### Ejecutar desde Windows PowerShell

Desde la carpeta local del repositorio, introduce la contraseña de SQL como valor oculto y ejecútalo sin copiar secretos al chat:

\`\`\`powershell
$securePassword = Read-Host "Contraseña de resilia_api" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)

try {
    $env:AZURE_SQL_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $env:AZURE_SQL_SERVER = "sql-resiliaunt1.database.windows.net"
    $env:AZURE_SQL_DATABASE = "ResiliaUNT_DB"
    $env:AZURE_SQL_USER = "resilia_api"

    node scripts/provision-synthetic-credentials.mjs
}
finally {
    Remove-Item Env:AZURE_SQL_PASSWORD -ErrorAction SilentlyContinue
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $securePassword = $null
}
\`\`\`

El script pedirá escribir \`PROVISION\` antes de modificar los hashes. Si se cancela, no realiza cambios. Si se ejecuta otra vez, las cuentas que ya tienen hash se omiten.

## Activación controlada

No activar \`AZURE_SQL_APP_ENABLED\` hasta cumplir todos estos puntos:

- Esta rama se integra mediante PR y pasa TypeScript, pruebas, lint y build.
- Se ha ejecutado el generador de credenciales en el entorno correcto y se ha conservado el CSV privado.
- Se ha comprobado el acceso con al menos una cuenta sintética de estudiante y una de terapeuta.
- Se han probado los límites de autorización: un estudiante no puede leer datos de otro y un terapeuta no puede consultar estudiantes fuera de su asignación.
- Se ha revisado el coste de mantener activa Azure SQL Serverless y se dispone de autorización del responsable del crédito.

## Límites conocidos antes de producción

- El limitador de intentos de inicio de sesión añadido aquí es por instancia y en memoria. Antes de usar cuentas reales se necesita un limitador compartido y persistente.
- No hay flujo público de restablecimiento de contraseña Azure. El administrador puede rotar una contraseña sintética individual ejecutando el script con `--rotate-email=correo@demo.invalid` y entregando el CSV actualizado de forma privada.
- Nexo y Brújula todavía no consumen contexto de Azure SQL.
- Las escrituras operativas se guardan en OLTP. El DataMart se actualiza mediante ETL, no después de cada escritura; por tanto, los informes reflejan el último ciclo de carga.
- \`resilia_api_role\` tiene lectura del esquema DataMart completo. La API debe seguir aplicando la identidad y la cartera autorizada en cada consulta. No exponer credenciales SQL al navegador ni permitir conexión directa desde clientes.
- Las contraseñas iniciales de este conjunto son solo para perfiles sintéticos de prueba. No usar este proceso como flujo de alta de usuarios reales sin controles institucionales adicionales.

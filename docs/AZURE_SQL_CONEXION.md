# Conexión inicial de ResiliaUNT con Azure SQL

Este documento describe la primera fase de integración. **No migra todavía las consultas funcionales ni la autenticación actual**, que continúan usando Supabase. La conexión Azure SQL se incorpora inicialmente para comprobar conectividad desde el backend de Render sin afectar el portal desplegado.

## Recursos Azure existentes

- Servidor lógico: `sql-resiliaunt1`
- Host: `sql-resiliaunt1.database.windows.net`
- Base de datos: `ResiliaUNT_DB`
- Región: `Chile Central`
- Puerto: `1433`
- Cómputo: General Purpose, Serverless, Gen5, máximo 1 vCore
- Pausa automática: 1 hora
- Firewall Render Oregon:
  - `74.220.48.0/24`
  - `74.220.56.0/24`

Los rangos de firewall son compartidos por Render en Oregon; no representan IP dedicadas exclusivamente a ResiliaUNT.

## Variables privadas para Render

Añadir en el servicio web `resiliaunt`, sección **Environment**, sin prefijo `NEXT_PUBLIC_`:

| Variable | Valor |
|---|---|
| `AZURE_SQL_SERVER` | `sql-resiliaunt1.database.windows.net` |
| `AZURE_SQL_PORT` | `1433` |
| `AZURE_SQL_DATABASE` | `ResiliaUNT_DB` |
| `AZURE_SQL_USER` | `resilia_admin` |
| `AZURE_SQL_PASSWORD` | Contraseña del administrador SQL definida al crear el servidor |
| `AZURE_SQL_ENCRYPT` | `true` |
| `AZURE_SQL_TRUST_SERVER_CERTIFICATE` | `false` |
| `AZURE_SQL_HEALTH_TOKEN` | Secreto aleatorio largo, creado por el propietario y guardado solo en Render |

No pegar la contraseña ni el token en GitHub, código fuente, archivos compartidos o conversaciones. Si la contraseña del administrador no se conserva, restablecerla desde el servidor SQL de Azure y actualizar el valor privado en Render.

## Prueba protegida

Una vez que esta rama esté desplegada en un entorno de prueba con esas variables configuradas, consultar:

`GET /api/azure-sql/health`

La ruta exige el encabezado:

`Authorization: Bearer <AZURE_SQL_HEALTH_TOKEN>`

Desde PowerShell:

```powershell
$headers = @{ Authorization = "Bearer TU_TOKEN_PRIVADO" }
Invoke-RestMethod -Uri "https://TU_HOST_RENDER/api/azure-sql/health" -Headers $headers
```

Resultado esperado:

```json
{
  "ok": true,
  "database": "ResiliaUNT_DB",
  "checkedAt": "..."
}
```

El endpoint devuelve 401 si el token no coincide, 404 si no se configuró el token y 503 si la conexión SQL falla. No devuelve la contraseña ni el detalle interno del error.

## Consideraciones de Serverless

- El pool Node mantiene como máximo dos conexiones.
- El mínimo del pool es cero.
- Las conexiones inactivas se liberan tras 15 segundos para favorecer la pausa automática de Azure SQL Serverless.
- Azure solo puede pausar la base cuando no hay sesiones activas ni actividad de CPU atribuible al usuario.
- Los primeros accesos después de una pausa pueden demorar más mientras Azure reanuda el cómputo.

## Alcance de esta fase

1. Verificar la conexión de red desde Render a Azure SQL.
2. Confirmar autenticación SQL y ejecución de una consulta inocua.
3. Después de validar, implementar el modelo OLTP, DataMart y ETL definido en el informe dimensional final.
4. Mantener Supabase como backend funcional hasta terminar la migración y las pruebas; no cambiar producción a medias.

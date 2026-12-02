# Compatibilidad del backend heredado Supabase

## Estado actual

La arquitectura desplegada de ResiliaUNT utiliza Azure SQL Database como backend principal de las sesiones que ingresan mediante el login Azure. Render aloja la aplicación web.

Supabase se conserva como compatibilidad para sesiones y componentes heredados de una fase anterior del proyecto. Esta guía ya no es el procedimiento de instalación o despliegue principal de ResiliaUNT.

**No ejecutes los pasos antiguos de instalación de Supabase como parte de la operación actual.** No vuelvas a cargar semillas, regenerar usuarios, reconstruir hechos ni cambiar variables de Render para seguir esta guía.

## Qué se conserva

- El código del cliente Supabase y sus tipos heredados.
- El contexto y las rutas que pueden atender sesiones anteriores de Supabase.
- Compatibilidad de autenticación para las sesiones antiguas que aún existan.

Los nuevos accesos Azure utilizan Azure SQL y las variables privadas configuradas en Render. La documentación de esta ruta se encuentra en:
- README.md
- docs/AZURE_SQL_CONEXION.md
- docs/AZURE_SQL_AUTHENTICATION.md
- docs/IMPLEMENTACION_ACTUAL.md
- database/azure-sql/README.md

## Migraciones históricas

Los scripts de database/supabase se conservan como historial técnico de la etapa anterior. No forman parte del procedimiento operativo Azure actual. No eliminarlos ni ejecutarlos de nuevo sin una migración aprobada y revisada.

## Seguridad

Las claves Supabase, si todavía se requieren para sesiones heredadas, permanecen en variables privadas de servidor. Nunca agregarlas al repositorio ni exponerlas con el prefijo NEXT_PUBLIC_ cuando sean secretos de servidor.

La compatibilidad con Supabase no autoriza a introducir nuevas tablas o flujos funcionales allí para sustituir la ruta Azure actual.

# Autenticación de ResiliaUNT con Azure SQL

## Estado actual — 2 de diciembre de 2026

La autenticación Azure está habilitada en el servicio Render de ResiliaUNT. El despliegue actual incorpora el endpoint de login Azure y la resolución de la sesión contra Azure SQL.

La base conserva 200 cuentas sintéticas de estudiantes y 3 cuentas sintéticas de terapeutas. Sus credenciales ya fueron aprovisionadas en el entorno; se deben preservar tal como están.

**No ejecutar de nuevo el aprovisionamiento, no regenerar contraseñas y no sobrescribir hashes existentes.** Esta guía describe el mecanismo desplegado; no es una solicitud para volver a ejecutar el proceso de provisión.

## Flujo de inicio de sesión

1. El formulario de acceso envía correo y contraseña a POST /api/auth/azure-login cuando AZURE_SQL_APP_ENABLED está habilitado.
2. El backend consulta oltp_resiliencia.usp_obtener_credencial. La aplicación no necesita acceso SELECT directo a la columna password_hash.
3. La contraseña se verifica mediante el hash scrypt almacenado. Una credencial inexistente, inactiva o incorrecta produce una respuesta genérica de acceso no válido.
4. El servidor firma las claims de sesión y las entrega en una cookie Azure.
5. En cada solicitud protegida, getApplicationContext vuelve a consultar Azure SQL para confirmar que el perfil existe, coincide con el identificador y el código de cuenta, y permanece activo.
6. Las APIs comprueban el rol y la relación terapeuta-estudiante vigente antes de entregar o modificar información.

El backend no confía únicamente en el contenido de la cookie para autorizar la consulta de datos. La identidad y el alcance se vuelven a validar contra la base de datos.

## Cookies y duración

La cookie de sesión usa HttpOnly, Secure en producción, SameSite=Lax y ruta raíz. La sesión expira a las cuatro horas. Al iniciar sesión con Azure, se limpia la cookie del selector demo anterior para evitar mezclar identidades.

El acceso por /demo es un flujo separado, destinado al selector de perfiles sintéticos. No equivale al login ordinario con correo y contraseña.

## Formato de contraseña

El backend usa scrypt con parámetros versionados y sal aleatoria por contraseña. La verificación compara el resultado en tiempo constante y falla de forma cerrada ante formatos no reconocidos o malformados.

La documentación antigua que indique bcrypt o hashes vacíos no describe el mecanismo implementado actualmente. Tampoco debe utilizarse un procedimiento de provisión nuevo para sustituir las credenciales que ya existen.

## Limitaciones conocidas

- El limitador de intentos se mantiene en memoria por instancia. Es una protección básica para el entorno sintético; antes de habilitar usuarios reales necesita un mecanismo compartido y persistente.
- No hay un flujo de restablecimiento de contraseña Azure para usuarios finales.
- La prueba automatizada de CI y el despliegue LIVE no sustituyen la prueba E2E de login con una cuenta estudiante y otra terapeuta.
- La aplicación mantiene Supabase como compatibilidad para sesiones heredadas; Azure es la ruta de autenticación principal cuando el usuario inicia sesión por el formulario Azure.
- Los accesos actuales corresponden exclusivamente a identidades ficticias y datos sintéticos. No usar este mecanismo para cuentas institucionales reales sin evaluación adicional.

## Verificaciones

Comprobado en el repositorio y en Render:
- endpoint POST /api/auth/azure-login presente;
- AZURE_SQL_APP_ENABLED habilitado en el servicio Render;
- cookies de sesión firmadas y comprobación del perfil activo en Azure SQL;
- commit 5a604612791f5e3bfd39105cb6a7129fe53a6c96 desplegado como LIVE.

Pendiente:
- probar el inicio de sesión de una cuenta sintética existente;
- confirmar en navegador el acceso de estudiante y terapeuta;
- probar que cada perfil solo puede consultar su propio alcance.

No se deben compartir contraseñas, hashes, cadenas de conexión ni tokens en este documento, en el repositorio o en el chat.

/* Las contraseñas sintéticas NO se insertan desde SQL.
   El servicio backend genera hashes scrypt versionados y guarda solo password_hash. */
PRINT N'001_oltp.sql: estructura OLTP creada/verificada.';
GO

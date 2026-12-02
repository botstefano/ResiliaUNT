/*
  RESILIAUNT — Roles y permisos mínimos de base de datos
  Script: 007_seguridad_api.sql
  Crea roles y vistas administrativas sin hashes.
  NO crea usuarios ni contraseñas: esos secretos se configuran aparte y nunca se guardan en Git.
*/
SET NOCOUNT ON;
GO

IF DATABASE_PRINCIPAL_ID(N'resilia_api_role') IS NULL
    CREATE ROLE resilia_api_role AUTHORIZATION dbo;
IF DATABASE_PRINCIPAL_ID(N'resilia_etl_role') IS NULL
    CREATE ROLE resilia_etl_role AUTHORIZATION dbo;
GO

/* Vistas administrativas: nunca exponen password_hash ni tipo_trauma. */
CREATE OR ALTER VIEW oltp_resiliencia.v_cuentas_estudiantes
AS
SELECT
    id_estudiante,codigo_universitario,nombre,edad,genero,
    ciclo_academico,turno,email,activo
FROM oltp_resiliencia.estudiante;
GO

CREATE OR ALTER VIEW oltp_resiliencia.v_cuentas_terapeutas
AS
SELECT
    id_terapeuta,codigo_terapeuta,nombre,especialidad,
    colegiatura,email,activo
FROM oltp_resiliencia.terapeuta;
GO

/* La API puede resolver credenciales solo mediante esta operación del servidor.
   La ejecución como OWNER permite leer password_hash sin conceder SELECT directo a la tabla. */
CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_obtener_credencial
    @email NVARCHAR(150)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante WHERE email=@email)
       AND EXISTS (SELECT 1 FROM oltp_resiliencia.terapeuta WHERE email=@email)
        THROW 51034, 'El correo está asociado a más de un tipo de cuenta.', 1;

    SELECT
        N'estudiante' AS tipo_cuenta,
        e.id_estudiante AS id_usuario,
        e.id_estudiante,
        CAST(NULL AS INT) AS id_terapeuta,
        e.codigo_universitario AS codigo_usuario,
        e.email,
        e.password_hash,
        e.activo
    FROM oltp_resiliencia.estudiante e
    WHERE e.email=@email

    UNION ALL

    SELECT
        N'terapeuta' AS tipo_cuenta,
        t.id_terapeuta AS id_usuario,
        CAST(NULL AS INT) AS id_estudiante,
        t.id_terapeuta,
        t.codigo_terapeuta AS codigo_usuario,
        t.email,
        t.password_hash,
        t.activo
    FROM oltp_resiliencia.terapeuta t
    WHERE t.email=@email;
END;
GO

/* Alta y actualización de perfiles sin exponer columnas restringidas. */
CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_crear_estudiante
    @codigo_universitario VARCHAR(20),
    @nombre NVARCHAR(150),
    @edad TINYINT=NULL,
    @genero NVARCHAR(20)=NULL,
    @ciclo_academico TINYINT=NULL,
    @turno NVARCHAR(20)=NULL,
    @email NVARCHAR(150)=NULL
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO oltp_resiliencia.estudiante
        (codigo_universitario,nombre,edad,genero,ciclo_academico,turno,email,activo)
    VALUES
        (@codigo_universitario,@nombre,@edad,@genero,@ciclo_academico,@turno,@email,1);

    SELECT CAST(SCOPE_IDENTITY() AS INT) AS id_estudiante;
END;
GO

CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_actualizar_estudiante
    @id_estudiante INT,
    @nombre NVARCHAR(150),
    @edad TINYINT=NULL,
    @genero NVARCHAR(20)=NULL,
    @ciclo_academico TINYINT=NULL,
    @turno NVARCHAR(20)=NULL,
    @email NVARCHAR(150)=NULL,
    @activo BIT
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE oltp_resiliencia.estudiante
    SET nombre=@nombre,edad=@edad,genero=@genero,
        ciclo_academico=@ciclo_academico,turno=@turno,email=@email,activo=@activo
    WHERE id_estudiante=@id_estudiante;

    IF @@ROWCOUNT=0
        THROW 51035, 'No se encontró el estudiante.', 1;
END;
GO

CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_crear_terapeuta
    @codigo_terapeuta VARCHAR(20),
    @nombre NVARCHAR(150),
    @especialidad NVARCHAR(100)=NULL,
    @colegiatura VARCHAR(50)=NULL,
    @email NVARCHAR(150)=NULL
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO oltp_resiliencia.terapeuta
        (codigo_terapeuta,nombre,especialidad,colegiatura,email,activo)
    VALUES
        (@codigo_terapeuta,@nombre,@especialidad,@colegiatura,@email,1);

    SELECT CAST(SCOPE_IDENTITY() AS INT) AS id_terapeuta;
END;
GO

CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_actualizar_terapeuta
    @id_terapeuta INT,
    @nombre NVARCHAR(150),
    @especialidad NVARCHAR(100)=NULL,
    @colegiatura VARCHAR(50)=NULL,
    @email NVARCHAR(150)=NULL,
    @activo BIT
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE oltp_resiliencia.terapeuta
    SET nombre=@nombre,especialidad=@especialidad,
        colegiatura=@colegiatura,email=@email,activo=@activo
    WHERE id_terapeuta=@id_terapeuta;

    IF @@ROWCOUNT=0
        THROW 51036, 'No se encontró el terapeuta.', 1;
END;
GO

CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_actualizar_hash_estudiante
    @id_estudiante INT,
    @password_hash NVARCHAR(255)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    IF NULLIF(LTRIM(RTRIM(@password_hash)),N'') IS NULL
        THROW 51030, 'password_hash no puede estar vacío.', 1;

    UPDATE oltp_resiliencia.estudiante
    SET password_hash=@password_hash
    WHERE id_estudiante=@id_estudiante;

    IF @@ROWCOUNT=0
        THROW 51031, 'No se encontró el estudiante.', 1;
END;
GO

CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_actualizar_hash_terapeuta
    @id_terapeuta INT,
    @password_hash NVARCHAR(255)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    IF NULLIF(LTRIM(RTRIM(@password_hash)),N'') IS NULL
        THROW 51032, 'password_hash no puede estar vacío.', 1;

    UPDATE oltp_resiliencia.terapeuta
    SET password_hash=@password_hash
    WHERE id_terapeuta=@id_terapeuta;

    IF @@ROWCOUNT=0
        THROW 51033, 'No se encontró el terapeuta.', 1;
END;
GO

/* Consultas analíticas y catálogos. */
GRANT SELECT ON SCHEMA::datamart_resiliencia TO resilia_api_role;
GRANT SELECT ON OBJECT::oltp_resiliencia.v_cuentas_estudiantes TO resilia_api_role;
GRANT SELECT ON OBJECT::oltp_resiliencia.v_cuentas_terapeutas TO resilia_api_role;

GRANT SELECT ON OBJECT::oltp_resiliencia.sala_terapia TO resilia_api_role;
GRANT SELECT ON OBJECT::oltp_resiliencia.habito TO resilia_api_role;
GRANT SELECT ON OBJECT::oltp_resiliencia.instrumento_evaluacion TO resilia_api_role;

/* Acceso por columnas a perfiles: se excluyen tipo_trauma y password_hash. */
GRANT SELECT ON OBJECT::oltp_resiliencia.estudiante
    (id_estudiante,codigo_universitario,nombre,edad,genero,ciclo_academico,turno,email,activo,fecha_actualizacion)
    TO resilia_api_role;
GRANT SELECT ON OBJECT::oltp_resiliencia.terapeuta
    (id_terapeuta,codigo_terapeuta,nombre,especialidad,colegiatura,email,activo)
    TO resilia_api_role;

/* Escritura necesaria para los flujos operativos del portal. */
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.registro_diario TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.registro_meta_diaria TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.sesion_terapia TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.solicitud_sesion TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.evaluacion_clinica TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.evaluacion_resiliencia TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.detalle_respuesta_brs TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.evaluacion_crecimiento_postraumatico TO resilia_api_role;
GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.detalle_respuesta_ptgi TO resilia_api_role;

GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_obtener_credencial TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_crear_estudiante TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_actualizar_estudiante TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_crear_terapeuta TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_actualizar_terapeuta TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_actualizar_hash_estudiante TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_actualizar_hash_terapeuta TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_recalcular_brs TO resilia_api_role;
GRANT EXECUTE ON OBJECT::oltp_resiliencia.usp_recalcular_ptgi TO resilia_api_role;

/* ADF obtiene permiso para ejecutar únicamente el proceso ETL, no para modificar el esquema. */
GRANT EXECUTE ON OBJECT::etl_resiliencia.usp_cargar_datamart_resiliencia TO resilia_etl_role;
GO

/*
  Crear los usuarios de base de datos de forma separada con contraseñas que no se escriben aquí.
  Ejecutar en ResiliaUNT_DB después de elegir secretos privados:

  CREATE USER [resilia_api] WITH PASSWORD = N'<SECRETO_PRIVADO_CONFIGURADO_LOCALMENTE>';
  ALTER ROLE resilia_api_role ADD MEMBER [resilia_api];

  -- Para ADF, preferir identidad administrada o principal de servicio:
  -- CREATE USER [resilia_adf] FROM EXTERNAL PROVIDER;
  -- ALTER ROLE resilia_etl_role ADD MEMBER [resilia_adf];

  No usar resilia_admin como usuario de conexión permanente de la aplicación.
*/
PRINT N'007_seguridad_api.sql: roles, vistas y procedimientos de credenciales listos.';
GO

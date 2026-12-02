/*
  RESILIAUNT — Migración para registrar varios hábitos por estudiante y fecha
  Script: 011_habitos_multiples_por_dia.sql
  Ejecutar en ResiliaUNT_DB después de 009_reparacion_calidad_sinteticos.sql.
  Si también se ejecutó 010_agenda_sintetica_futura.sql, no es necesario repetirlo.

  Conserva registro_diario como tabla de grano diario para metas y red de apoyo.
  Crea un detalle independiente por hábito y migra allí todos los hábitos
  existentes. No elimina ni actualiza filas históricas de registro_diario.
*/
USE ResiliaUNT_DB;
GO
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID(N'oltp_resiliencia.estudiante',N'U') IS NULL
    THROW 51300, 'Falta oltp_resiliencia.estudiante. Ejecute primero los scripts base.', 1;
IF OBJECT_ID(N'oltp_resiliencia.habito',N'U') IS NULL
    THROW 51301, 'Falta oltp_resiliencia.habito. Ejecute primero los scripts base.', 1;
IF OBJECT_ID(N'oltp_resiliencia.registro_diario',N'U') IS NULL
    THROW 51302, 'Falta oltp_resiliencia.registro_diario.', 1;
IF COL_LENGTH(N'oltp_resiliencia.registro_diario',N'habito_completado') IS NULL
    THROW 51303, 'Falta habito_completado. Ejecute 008_app_backend.sql.', 1;
IF DATABASE_PRINCIPAL_ID(N'resilia_api_role') IS NULL
    THROW 51304, 'Falta resilia_api_role. Ejecute 007_seguridad_api.sql.', 1;

BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID(N'oltp_resiliencia.registro_habito',N'U') IS NULL
    BEGIN
        CREATE TABLE oltp_resiliencia.registro_habito (
            id_registro_habito BIGINT IDENTITY(1,1) NOT NULL
                CONSTRAINT PK_registro_habito_detalle PRIMARY KEY,
            id_estudiante INT NOT NULL,
            fecha DATE NOT NULL,
            id_habito INT NOT NULL,
            intensidad NVARCHAR(20) NOT NULL,
            completado BIT NOT NULL
                CONSTRAINT DF_registro_habito_detalle_completado DEFAULT(1),
            created_at DATETIME2(0) NOT NULL
                CONSTRAINT DF_registro_habito_detalle_created DEFAULT(SYSUTCDATETIME()),
            updated_at DATETIME2(0) NULL,
            CONSTRAINT FK_registro_habito_detalle_estudiante FOREIGN KEY(id_estudiante)
                REFERENCES oltp_resiliencia.estudiante(id_estudiante),
            CONSTRAINT FK_registro_habito_detalle_catalogo FOREIGN KEY(id_habito)
                REFERENCES oltp_resiliencia.habito(id_habito),
            CONSTRAINT UQ_registro_habito_detalle_estudiante_fecha_habito
                UNIQUE(id_estudiante,fecha,id_habito),
            CONSTRAINT CK_registro_habito_detalle_intensidad
                CHECK(intensidad IN (N'Alta',N'Media',N'Baja'))
        );
    END;

    /* La clave compuesta permite varios hábitos en una fecha, pero no duplicar
       el mismo hábito para el mismo estudiante y día. */
    IF NOT EXISTS (
        SELECT 1
        FROM sys.indexes
        WHERE object_id=OBJECT_ID(N'oltp_resiliencia.registro_habito')
          AND name IN (
              N'UQ_registro_habito_detalle_estudiante_fecha_habito',
              N'UX_registro_habito_detalle_estudiante_fecha_habito',
              N'UQ_registro_habito_estudiante_fecha_habito',
              N'UX_registro_habito_estudiante_fecha_habito'
          )
    )
    BEGIN
        CREATE UNIQUE INDEX UX_registro_habito_detalle_estudiante_fecha_habito
            ON oltp_resiliencia.registro_habito(id_estudiante,fecha,id_habito);
    END;

    /* Migra los datos actuales sin eliminar las columnas ni las filas de origen.
       La restricción diaria anterior garantiza como máximo un registro legacy
       por estudiante y fecha, por eso la operación es idempotente. */
    DECLARE @FilasMigradas INT=0;

    INSERT INTO oltp_resiliencia.registro_habito
        (id_estudiante,fecha,id_habito,intensidad,completado)
    SELECT
        r.id_estudiante,
        r.fecha,
        r.id_habito,
        r.intensidad,
        r.habito_completado
    FROM oltp_resiliencia.registro_diario r
    WHERE r.id_habito IS NOT NULL
      AND r.intensidad IS NOT NULL
      AND r.dias_registrados=1
      AND NOT EXISTS (
          SELECT 1
          FROM oltp_resiliencia.registro_habito h
          WHERE h.id_estudiante=r.id_estudiante
            AND h.fecha=r.fecha
            AND h.id_habito=r.id_habito
      );

    SET @FilasMigradas=@@ROWCOUNT;

    GRANT SELECT,INSERT,UPDATE ON OBJECT::oltp_resiliencia.registro_habito TO resilia_api_role;

    IF EXISTS (
        SELECT id_estudiante,fecha,id_habito
        FROM oltp_resiliencia.registro_habito
        GROUP BY id_estudiante,fecha,id_habito
        HAVING COUNT_BIG(*)>1
    )
        THROW 51305, 'Se detectaron hábitos duplicados para estudiante, fecha y hábito.', 1;

    COMMIT TRANSACTION;

    SELECT
        N'OK' AS estado_migracion,
        @FilasMigradas AS filas_migradas_desde_registro_diario,
        (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_habito) AS total_registros_habito,
        (SELECT COUNT_BIG(DISTINCT id_estudiante) FROM oltp_resiliencia.registro_habito) AS estudiantes_con_habitos,
        (
            SELECT COUNT_BIG(*)
            FROM (
                SELECT id_estudiante,fecha
                FROM oltp_resiliencia.registro_habito
                GROUP BY id_estudiante,fecha
                HAVING COUNT_BIG(*)>1
            ) AS DiasConVariosHabitos
        ) AS dias_con_varios_habitos;
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO

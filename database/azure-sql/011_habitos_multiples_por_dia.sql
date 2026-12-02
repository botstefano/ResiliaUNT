/*
  RESILIAUNT — Migración para registrar varios hábitos por estudiante y fecha
  Script: 011_habitos_multiples_por_dia.sql
  Ejecutar en ResiliaUNT_DB después de 009_reparacion_calidad_sinteticos.sql.
  Si también se ejecutó 010_agenda_sintetica_futura.sql, no es necesario repetirlo.

  Conserva registro_diario como tabla de grano diario para metas y red de apoyo.
  Crea un detalle independiente por hábito y migra los hábitos históricos.
  No elimina ni actualiza filas históricas de registro_diario.

  Los constraints se dejan sin nombres explícitos para evitar colisiones con
  objetos de 001_oltp.sql y 008_app_backend.sql u otras instalaciones previas.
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
            id_registro_habito BIGINT IDENTITY(1,1) NOT NULL,
            id_estudiante INT NOT NULL,
            fecha DATE NOT NULL,
            id_habito INT NOT NULL,
            intensidad NVARCHAR(20) NOT NULL,
            completado BIT NOT NULL DEFAULT(1),
            created_at DATETIME2(0) NOT NULL DEFAULT(SYSUTCDATETIME()),
            updated_at DATETIME2(0) NULL,
            PRIMARY KEY (id_registro_habito),
            FOREIGN KEY (id_estudiante)
                REFERENCES oltp_resiliencia.estudiante(id_estudiante),
            FOREIGN KEY (id_habito)
                REFERENCES oltp_resiliencia.habito(id_habito),
            CHECK (intensidad IN (N'Alta',N'Media',N'Baja'))
        );
    END;

    /* Verifica que una tabla preexistente tenga las columnas requeridas. */
    IF COL_LENGTH(N'oltp_resiliencia.registro_habito',N'id_registro_habito') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'id_estudiante') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'fecha') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'id_habito') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'intensidad') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'completado') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'created_at') IS NULL
       OR COL_LENGTH(N'oltp_resiliencia.registro_habito',N'updated_at') IS NULL
        THROW 51306, 'registro_habito ya existe, pero su estructura no coincide con la migración esperada. No se modificó la tabla.', 1;

    /* La unicidad es por estudiante + fecha + hábito. Se reconoce cualquier
       índice UNIQUE con esas tres columnas, aunque tenga otro nombre. */
    IF EXISTS (
        SELECT 1
        FROM oltp_resiliencia.registro_habito
        GROUP BY id_estudiante,fecha,id_habito
        HAVING COUNT_BIG(*)>1
    )
        THROW 51305, 'Se detectaron hábitos duplicados para estudiante, fecha y hábito. No se creó el índice único.', 1;

    IF NOT EXISTS (
        SELECT 1
        FROM sys.indexes i
        WHERE i.object_id=OBJECT_ID(N'oltp_resiliencia.registro_habito')
          AND i.is_unique=1
          AND i.is_disabled=0
          AND i.has_filter=0
          AND (
              SELECT COUNT(*)
              FROM sys.index_columns ic
              WHERE ic.object_id=i.object_id
                AND ic.index_id=i.index_id
                AND ic.key_ordinal>0
          )=3
          AND EXISTS (
              SELECT 1
              FROM sys.index_columns ic
              INNER JOIN sys.columns c
                ON c.object_id=ic.object_id AND c.column_id=ic.column_id
              WHERE ic.object_id=i.object_id
                AND ic.index_id=i.index_id
                AND ic.key_ordinal=1
                AND c.name=N'id_estudiante'
          )
          AND EXISTS (
              SELECT 1
              FROM sys.index_columns ic
              INNER JOIN sys.columns c
                ON c.object_id=ic.object_id AND c.column_id=ic.column_id
              WHERE ic.object_id=i.object_id
                AND ic.index_id=i.index_id
                AND ic.key_ordinal=2
                AND c.name=N'fecha'
          )
          AND EXISTS (
              SELECT 1
              FROM sys.index_columns ic
              INNER JOIN sys.columns c
                ON c.object_id=ic.object_id AND c.column_id=ic.column_id
              WHERE ic.object_id=i.object_id
                AND ic.index_id=i.index_id
                AND ic.key_ordinal=3
                AND c.name=N'id_habito'
          )
    )
    BEGIN
        IF EXISTS (
            SELECT 1
            FROM sys.indexes
            WHERE object_id=OBJECT_ID(N'oltp_resiliencia.registro_habito')
              AND name=N'UX_registro_habito_estudiante_fecha_habito'
        )
            THROW 51307, 'El índice UX_registro_habito_estudiante_fecha_habito existe con otra definición. Revise la tabla antes de continuar.', 1;

        CREATE UNIQUE INDEX UX_registro_habito_estudiante_fecha_habito
            ON oltp_resiliencia.registro_habito(id_estudiante,fecha,id_habito);
    END;

    /* Migra los datos históricos sin eliminar ni actualizar el origen.
       La clave compuesta evita duplicar una migración ya ejecutada. */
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
        THROW 51308, 'La validación final detectó hábitos duplicados.', 1;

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

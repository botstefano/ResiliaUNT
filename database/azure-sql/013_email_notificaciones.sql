/*
  RESILIAUNT — Control de idempotencia de notificaciones automáticas
  Script: 013_email_notificaciones.sql
  Ejecutar en ResiliaUNT_DB después de 012_chatbot_alertas.sql.

  Guarda únicamente el estado técnico de envío. No almacena el cuerpo del
  correo, direcciones de destinatarios ni información clínica.
*/
USE ResiliaUNT_DB;
GO
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID(N'oltp_resiliencia.estudiante', N'U') IS NULL
    THROW 51400, 'Falta oltp_resiliencia.estudiante. Ejecute primero los scripts base.', 1;

IF OBJECT_ID(N'oltp_resiliencia.email_notificacion_log', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.email_notificacion_log (
        id_notificacion BIGINT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_email_notificacion_log PRIMARY KEY,
        clave_evento NVARCHAR(190) NOT NULL,
        id_estudiante INT NOT NULL,
        tipo NVARCHAR(50) NOT NULL,
        estado NVARCHAR(15) NOT NULL
            CONSTRAINT DF_email_notificacion_estado DEFAULT (N'EnProceso'),
        intentos SMALLINT NOT NULL
            CONSTRAINT DF_email_notificacion_intentos DEFAULT (1),
        creado_en DATETIME2(0) NOT NULL
            CONSTRAINT DF_email_notificacion_creado DEFAULT (SYSUTCDATETIME()),
        ultimo_intento_en DATETIME2(0) NOT NULL
            CONSTRAINT DF_email_notificacion_intento DEFAULT (SYSUTCDATETIME()),
        enviado_en DATETIME2(0) NULL,
        CONSTRAINT FK_email_notificacion_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT CK_email_notificacion_tipo CHECK (
            tipo IN (
                N'recordatorio_sesion',
                N'recordatorio_registro_diario',
                N'resumen_semanal',
                N'recordatorio_meta'
            )
        ),
        CONSTRAINT CK_email_notificacion_estado CHECK (
            estado IN (N'EnProceso', N'Enviado', N'Error')
        ),
        CONSTRAINT CK_email_notificacion_intentos CHECK (intentos > 0)
    );
END;
GO

IF COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'clave_evento') IS NULL
   OR COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'id_estudiante') IS NULL
   OR COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'tipo') IS NULL
   OR COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'estado') IS NULL
   OR COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'intentos') IS NULL
   OR COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'ultimo_intento_en') IS NULL
   OR COL_LENGTH(N'oltp_resiliencia.email_notificacion_log', N'enviado_en') IS NULL
    THROW 51401, 'email_notificacion_log existe, pero su estructura no coincide con la migración esperada.', 1;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.email_notificacion_log')
      AND name = N'UX_email_notificacion_clave_evento'
)
    CREATE UNIQUE INDEX UX_email_notificacion_clave_evento
        ON oltp_resiliencia.email_notificacion_log(clave_evento);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.email_notificacion_log')
      AND name = N'IX_email_notificacion_estudiante_tipo'
)
    CREATE INDEX IX_email_notificacion_estudiante_tipo
        ON oltp_resiliencia.email_notificacion_log(id_estudiante, tipo, ultimo_intento_en DESC)
        INCLUDE (estado, enviado_en);
GO

GRANT SELECT, INSERT, UPDATE
    ON OBJECT::oltp_resiliencia.email_notificacion_log TO resilia_api_role;
GO

SELECT
    N'OK' AS estado_migracion,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.email_notificacion_log) AS notificaciones_registradas,
    (SELECT COUNT_BIG(*) FROM sys.indexes
      WHERE object_id=OBJECT_ID(N'oltp_resiliencia.email_notificacion_log')
        AND name=N'UX_email_notificacion_clave_evento') AS indice_unico_creado;
GO

PRINT N'013_email_notificaciones.sql: bitácora idempotente de notificaciones creada/verificada.';
GO

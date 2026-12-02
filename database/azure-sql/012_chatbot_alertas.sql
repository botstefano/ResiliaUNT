USE ResiliaUNT_DB;
GO

/*
  RESILIAUNT — Avisos operativos de Nexo y Brújula en Azure SQL
  Crea una tabla independiente de las evaluaciones clínicas.
  No almacena el texto de las conversaciones ni relatos personales.
  Ejecutar una sola vez en ResiliaUNT_DB.
*/

IF OBJECT_ID(N'oltp_resiliencia.chatbot_alerta', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.chatbot_alerta (
        id_alerta BIGINT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_chatbot_alerta PRIMARY KEY,
        id_estudiante INT NOT NULL,
        id_terapeuta INT NOT NULL,
        tipo NVARCHAR(30) NOT NULL,
        estado NVARCHAR(20) NOT NULL
            CONSTRAINT DF_chatbot_alerta_estado DEFAULT (N'Pendiente'),
        creada_en DATETIME2(0) NOT NULL
            CONSTRAINT DF_chatbot_alerta_creada DEFAULT (SYSUTCDATETIME()),
        atendida_en DATETIME2(0) NULL,
        CONSTRAINT FK_chatbot_alerta_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_chatbot_alerta_terapeuta FOREIGN KEY (id_terapeuta)
            REFERENCES oltp_resiliencia.terapeuta(id_terapeuta),
        CONSTRAINT CK_chatbot_alerta_tipo CHECK (
            tipo IN (N'solicitud_contacto', N'prioridad_seguridad')
        ),
        CONSTRAINT CK_chatbot_alerta_estado CHECK (
            estado IN (N'Pendiente', N'Atendida')
        ),
        CONSTRAINT CK_chatbot_alerta_fechas CHECK (
            atendida_en IS NULL OR atendida_en >= creada_en
        )
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.chatbot_alerta')
      AND name = N'IX_chatbot_alerta_terapeuta_estado_fecha'
)
    CREATE INDEX IX_chatbot_alerta_terapeuta_estado_fecha
        ON oltp_resiliencia.chatbot_alerta(id_terapeuta, estado, creada_en DESC)
        INCLUDE (id_estudiante, tipo, atendida_en);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.chatbot_alerta')
      AND name = N'IX_chatbot_alerta_estudiante_tipo_fecha'
)
    CREATE INDEX IX_chatbot_alerta_estudiante_tipo_fecha
        ON oltp_resiliencia.chatbot_alerta(id_estudiante, tipo, estado, creada_en DESC);
GO

GRANT SELECT, INSERT, UPDATE
    ON OBJECT::oltp_resiliencia.chatbot_alerta TO resilia_api_role;
GO

PRINT N'012_chatbot_alertas.sql: tabla e índices de avisos de chat creados/verificados.';
GO

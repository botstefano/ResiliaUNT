/*
  RESILIAUNT — Azure SQL Database
  Script: 001_oltp.sql
  Modelo transaccional 3FN basado en Informe_ResiliaUNT_enfoque_dimensional_final2.
  Ejecutar en la base de datos ResiliaUNT_DB mediante SSMS o Azure Data Studio.
  Todos los datos que se cargarán con el generador posterior son sintéticos.
*/
SET NOCOUNT ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = N'oltp_resiliencia')
    EXEC(N'CREATE SCHEMA oltp_resiliencia AUTHORIZATION dbo;');
GO

/* Catálogos */
IF OBJECT_ID(N'oltp_resiliencia.sala_terapia', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.sala_terapia (
        id_sala        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sala_terapia PRIMARY KEY,
        codigo_sala    VARCHAR(20) NOT NULL,
        nombre_sala    NVARCHAR(100) NOT NULL,
        pabellon       NVARCHAR(100) NULL,
        modalidad      NVARCHAR(30) NOT NULL,
        capacidad      INT NOT NULL CONSTRAINT DF_sala_capacidad DEFAULT (1),
        CONSTRAINT UQ_sala_codigo UNIQUE (codigo_sala),
        CONSTRAINT CK_sala_capacidad CHECK (capacidad > 0),
        CONSTRAINT CK_sala_modalidad CHECK (modalidad IN (N'Presencial', N'Virtual', N'Grupal', N'Individual'))
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.terapeuta', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.terapeuta (
        id_terapeuta  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_terapeuta PRIMARY KEY,
        codigo_terapeuta VARCHAR(20) NOT NULL,
        nombre        NVARCHAR(150) NOT NULL,
        especialidad  NVARCHAR(100) NULL,
        colegiatura   VARCHAR(50) NULL,
        email         NVARCHAR(150) NULL,
        password_hash NVARCHAR(255) NULL,
        activo        BIT NOT NULL CONSTRAINT DF_terapeuta_activo DEFAULT (1),
        CONSTRAINT UQ_terapeuta_codigo UNIQUE (codigo_terapeuta)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.terapeuta') AND name=N'UX_terapeuta_email')
    CREATE UNIQUE INDEX UX_terapeuta_email ON oltp_resiliencia.terapeuta(email) WHERE email IS NOT NULL;
GO

IF OBJECT_ID(N'oltp_resiliencia.habito', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.habito (
        id_habito      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_habito PRIMARY KEY,
        codigo_habito  VARCHAR(20) NOT NULL,
        nombre         NVARCHAR(100) NOT NULL,
        categoria      NVARCHAR(50) NOT NULL,
        activo         BIT NOT NULL CONSTRAINT DF_habito_activo DEFAULT (1),
        CONSTRAINT UQ_habito_codigo UNIQUE (codigo_habito)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.estudiante', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.estudiante (
        id_estudiante       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_estudiante PRIMARY KEY,
        codigo_universitario VARCHAR(20) NOT NULL,
        nombre              NVARCHAR(150) NOT NULL,
        edad                TINYINT NULL,
        genero              NVARCHAR(20) NULL,
        ciclo_academico     TINYINT NULL,
        turno               NVARCHAR(20) NULL,
        tipo_trauma         NVARCHAR(100) NULL,
        email               NVARCHAR(150) NULL,
        password_hash       NVARCHAR(255) NULL,
        activo              BIT NOT NULL CONSTRAINT DF_estudiante_activo DEFAULT (1),
        fecha_actualizacion DATETIME2(0) NOT NULL CONSTRAINT DF_estudiante_actualizacion DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT UQ_estudiante_codigo UNIQUE (codigo_universitario),
        CONSTRAINT CK_estudiante_edad CHECK (edad IS NULL OR edad BETWEEN 16 AND 100),
        CONSTRAINT CK_estudiante_ciclo CHECK (ciclo_academico IS NULL OR ciclo_academico BETWEEN 1 AND 20)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.estudiante') AND name=N'UX_estudiante_email')
    CREATE UNIQUE INDEX UX_estudiante_email ON oltp_resiliencia.estudiante(email) WHERE email IS NOT NULL;
GO

IF OBJECT_ID(N'oltp_resiliencia.instrumento_evaluacion', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.instrumento_evaluacion (
        id_instrumento     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_instrumento_evaluacion PRIMARY KEY,
        codigo_instrumento VARCHAR(30) NOT NULL,
        nombre             NVARCHAR(150) NOT NULL,
        version_instrumento NVARCHAR(40) NOT NULL,
        numero_items       TINYINT NOT NULL,
        puntaje_minimo     TINYINT NOT NULL,
        puntaje_maximo     TINYINT NOT NULL,
        estado_validacion  NVARCHAR(50) NOT NULL,
        CONSTRAINT UQ_instrumento_version UNIQUE (codigo_instrumento, version_instrumento),
        CONSTRAINT CK_instrumento_rango CHECK (numero_items > 0 AND puntaje_maximo >= puntaje_minimo)
    );
END;
GO

/* Transacciones clínicas y de acompañamiento */
IF OBJECT_ID(N'oltp_resiliencia.evaluacion_clinica', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.evaluacion_clinica (
        id_evaluacion          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_evaluacion_clinica PRIMARY KEY,
        id_estudiante          INT NOT NULL,
        id_terapeuta           INT NOT NULL,
        id_sala                INT NOT NULL,
        fecha                  DATE NOT NULL,
        pensamientos_intrusivos DECIMAL(6,2) NOT NULL,
        periodo_referencia_dias SMALLINT NOT NULL CONSTRAINT DF_eval_clinica_periodo DEFAULT (7),
        CONSTRAINT FK_eval_clinica_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_eval_clinica_terapeuta FOREIGN KEY (id_terapeuta)
            REFERENCES oltp_resiliencia.terapeuta(id_terapeuta),
        CONSTRAINT FK_eval_clinica_sala FOREIGN KEY (id_sala)
            REFERENCES oltp_resiliencia.sala_terapia(id_sala),
        CONSTRAINT CK_eval_clinica_intrusivos CHECK (pensamientos_intrusivos >= 0),
        CONSTRAINT CK_eval_clinica_periodo CHECK (periodo_referencia_dias > 0)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.registro_diario', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.registro_diario (
        id_registro          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_registro_diario PRIMARY KEY,
        id_estudiante        INT NOT NULL,
        fecha                DATE NOT NULL,
        id_habito            INT NULL,
        intensidad           NVARCHAR(20) NULL,
        red_apoyo            NVARCHAR(20) NULL,
        dias_registrados     TINYINT NOT NULL CONSTRAINT DF_registro_dias DEFAULT (1),
        interacciones_sociales INT NOT NULL CONSTRAINT DF_registro_interacciones DEFAULT (0),
        CONSTRAINT FK_registro_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_registro_habito FOREIGN KEY (id_habito)
            REFERENCES oltp_resiliencia.habito(id_habito),
        CONSTRAINT UQ_registro_estudiante_fecha UNIQUE (id_estudiante, fecha),
        CONSTRAINT CK_registro_intensidad CHECK (intensidad IS NULL OR intensidad IN (N'Alta', N'Media', N'Baja')),
        CONSTRAINT CK_registro_red_apoyo CHECK (red_apoyo IS NULL OR red_apoyo IN (N'Alta', N'Media', N'Baja')),
        CONSTRAINT CK_registro_dias CHECK (dias_registrados IN (0,1)),
        CONSTRAINT CK_registro_interacciones CHECK (interacciones_sociales >= 0),
        CONSTRAINT CK_registro_habito_intensidad CHECK (
            (id_habito IS NULL AND intensidad IS NULL AND dias_registrados = 0)
            OR (id_habito IS NOT NULL AND intensidad IS NOT NULL AND dias_registrados = 1)
        )
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.registro_meta_diaria', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.registro_meta_diaria (
        id_meta_diaria    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_registro_meta_diaria PRIMARY KEY,
        id_registro       BIGINT NOT NULL,
        meta_categoria    NVARCHAR(50) NOT NULL,
        metas_cumplidas   INT NOT NULL CONSTRAINT DF_meta_cumplidas DEFAULT (0),
        metas_pendientes  INT NOT NULL CONSTRAINT DF_meta_pendientes DEFAULT (0),
        CONSTRAINT FK_meta_registro FOREIGN KEY (id_registro)
            REFERENCES oltp_resiliencia.registro_diario(id_registro),
        CONSTRAINT UQ_meta_registro_categoria UNIQUE (id_registro, meta_categoria),
        CONSTRAINT CK_meta_categoria CHECK (meta_categoria IN (N'Salud', N'Social', N'Laboral')),
        CONSTRAINT CK_meta_cumplidas CHECK (metas_cumplidas >= 0),
        CONSTRAINT CK_meta_pendientes CHECK (metas_pendientes >= 0)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.sesion_terapia', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.sesion_terapia (
        id_sesion          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sesion_terapia PRIMARY KEY,
        id_estudiante      INT NOT NULL,
        id_terapeuta       INT NOT NULL,
        id_sala            INT NOT NULL,
        fecha_hora_inicio  DATETIME2(0) NOT NULL,
        fecha_hora_fin     DATETIME2(0) NULL,
        estado             NVARCHAR(20) NOT NULL,
        observacion_operativa NVARCHAR(300) NULL,
        CONSTRAINT FK_sesion_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_sesion_terapeuta FOREIGN KEY (id_terapeuta)
            REFERENCES oltp_resiliencia.terapeuta(id_terapeuta),
        CONSTRAINT FK_sesion_sala FOREIGN KEY (id_sala)
            REFERENCES oltp_resiliencia.sala_terapia(id_sala),
        CONSTRAINT CK_sesion_estado CHECK (estado IN (N'Programada', N'Realizada', N'Cancelada', N'No asistió')),
        CONSTRAINT CK_sesion_fechas CHECK (fecha_hora_fin IS NULL OR fecha_hora_fin > fecha_hora_inicio)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.solicitud_sesion', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.solicitud_sesion (
        id_solicitud         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_solicitud_sesion PRIMARY KEY,
        id_estudiante        INT NOT NULL,
        fecha_solicitud      DATETIME2(0) NOT NULL CONSTRAINT DF_solicitud_fecha DEFAULT (SYSDATETIME()),
        motivo_breve         NVARCHAR(300) NULL,
        estado               NVARCHAR(20) NOT NULL CONSTRAINT DF_solicitud_estado DEFAULT (N'Pendiente'),
        id_terapeuta_asignado INT NULL,
        CONSTRAINT FK_solicitud_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_solicitud_terapeuta FOREIGN KEY (id_terapeuta_asignado)
            REFERENCES oltp_resiliencia.terapeuta(id_terapeuta),
        CONSTRAINT CK_solicitud_estado CHECK (estado IN (N'Pendiente', N'Atendida', N'Rechazada'))
    );
END;
GO

/* BRS — Brief Resilience Scale: respuestas originales conservadas; ítems 2, 4 y 6 se recodifican al calcular. */
IF OBJECT_ID(N'oltp_resiliencia.evaluacion_resiliencia', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.evaluacion_resiliencia (
        id_evaluacion_brs  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_evaluacion_resiliencia PRIMARY KEY,
        id_estudiante      INT NOT NULL,
        id_instrumento     INT NOT NULL,
        fecha              DATE NOT NULL,
        consentimiento_registrado BIT NOT NULL CONSTRAINT DF_brs_consentimiento DEFAULT (0),
        estado_evaluacion  NVARCHAR(20) NOT NULL CONSTRAINT DF_brs_estado DEFAULT (N'Incompleta'),
        puntaje_brs_promedio DECIMAL(4,2) NULL,
        CONSTRAINT FK_brs_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_brs_instrumento FOREIGN KEY (id_instrumento)
            REFERENCES oltp_resiliencia.instrumento_evaluacion(id_instrumento),
        CONSTRAINT CK_brs_estado CHECK (estado_evaluacion IN (N'Incompleta', N'Completa', N'Validada')),
        CONSTRAINT CK_brs_puntaje CHECK (puntaje_brs_promedio IS NULL OR puntaje_brs_promedio BETWEEN 1 AND 5)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.detalle_respuesta_brs', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.detalle_respuesta_brs (
        id_respuesta       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_detalle_respuesta_brs PRIMARY KEY,
        id_evaluacion_brs  BIGINT NOT NULL,
        numero_item        TINYINT NOT NULL,
        puntaje_original   TINYINT NOT NULL,
        CONSTRAINT FK_brs_detalle_evaluacion FOREIGN KEY (id_evaluacion_brs)
            REFERENCES oltp_resiliencia.evaluacion_resiliencia(id_evaluacion_brs),
        CONSTRAINT UQ_brs_item UNIQUE (id_evaluacion_brs, numero_item),
        CONSTRAINT CK_brs_item CHECK (numero_item BETWEEN 1 AND 6),
        CONSTRAINT CK_brs_respuesta CHECK (puntaje_original BETWEEN 1 AND 5)
    );
END;
GO

/* PTGI-21 — crecimiento postraumático: auto-reporte independiente; puntaje global 0–105. */
IF OBJECT_ID(N'oltp_resiliencia.evaluacion_crecimiento_postraumatico', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.evaluacion_crecimiento_postraumatico (
        id_evaluacion_cpt BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_evaluacion_crecimiento_postraumatico PRIMARY KEY,
        id_estudiante     INT NOT NULL,
        id_terapeuta      INT NULL,
        id_instrumento    INT NOT NULL,
        fecha             DATE NOT NULL,
        fecha_evento_referido DATE NULL,
        consentimiento_registrado BIT NOT NULL CONSTRAINT DF_ptgi_consentimiento DEFAULT (0),
        puntaje_total_cpt SMALLINT NULL,
        estado_evaluacion NVARCHAR(20) NOT NULL CONSTRAINT DF_ptgi_estado DEFAULT (N'Incompleta'),
        CONSTRAINT FK_ptgi_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT FK_ptgi_terapeuta FOREIGN KEY (id_terapeuta)
            REFERENCES oltp_resiliencia.terapeuta(id_terapeuta),
        CONSTRAINT FK_ptgi_instrumento FOREIGN KEY (id_instrumento)
            REFERENCES oltp_resiliencia.instrumento_evaluacion(id_instrumento),
        CONSTRAINT CK_ptgi_estado CHECK (estado_evaluacion IN (N'Incompleta', N'Completa', N'Validada')),
        CONSTRAINT CK_ptgi_puntaje CHECK (puntaje_total_cpt IS NULL OR puntaje_total_cpt BETWEEN 0 AND 105)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.detalle_respuesta_ptgi', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.detalle_respuesta_ptgi (
        id_respuesta       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_detalle_respuesta_ptgi PRIMARY KEY,
        id_evaluacion_cpt  BIGINT NOT NULL,
        numero_item        TINYINT NOT NULL,
        puntaje            TINYINT NOT NULL,
        CONSTRAINT FK_ptgi_detalle_evaluacion FOREIGN KEY (id_evaluacion_cpt)
            REFERENCES oltp_resiliencia.evaluacion_crecimiento_postraumatico(id_evaluacion_cpt),
        CONSTRAINT UQ_ptgi_item UNIQUE (id_evaluacion_cpt, numero_item),
        CONSTRAINT CK_ptgi_item CHECK (numero_item BETWEEN 1 AND 21),
        CONSTRAINT CK_ptgi_respuesta CHECK (puntaje BETWEEN 0 AND 5)
    );
END;
GO

/* Marcar cambios de atributos descriptivos para la futura dimensión SCD tipo 2.
   La granularidad histórica es diaria porque el informe define fechas de vigencia como DATE. */
CREATE OR ALTER TRIGGER oltp_resiliencia.tr_estudiante_fecha_actualizacion
ON oltp_resiliencia.estudiante
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    IF TRIGGER_NESTLEVEL() > 1 RETURN;

    IF UPDATE(nombre) OR UPDATE(edad) OR UPDATE(genero)
       OR UPDATE(ciclo_academico) OR UPDATE(turno)
    BEGIN
        UPDATE e
        SET fecha_actualizacion = SYSUTCDATETIME()
        FROM oltp_resiliencia.estudiante AS e
        INNER JOIN inserted AS i ON i.id_estudiante = e.id_estudiante;
    END;
END;
GO

/* Índices para consultas y uniones habituales del OLTP. */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.evaluacion_clinica') AND name=N'IX_eval_clinica_estudiante_fecha')
    CREATE INDEX IX_eval_clinica_estudiante_fecha ON oltp_resiliencia.evaluacion_clinica(id_estudiante, fecha);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.sesion_terapia') AND name=N'IX_sesion_estudiante_inicio')
    CREATE INDEX IX_sesion_estudiante_inicio ON oltp_resiliencia.sesion_terapia(id_estudiante, fecha_hora_inicio);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.registro_diario') AND name=N'IX_registro_fecha_estudiante')
    CREATE INDEX IX_registro_fecha_estudiante ON oltp_resiliencia.registro_diario(fecha, id_estudiante);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.evaluacion_resiliencia') AND name=N'IX_brs_estudiante_fecha')
    CREATE INDEX IX_brs_estudiante_fecha ON oltp_resiliencia.evaluacion_resiliencia(id_estudiante, fecha);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'oltp_resiliencia.evaluacion_crecimiento_postraumatico') AND name=N'IX_ptgi_estudiante_fecha')
    CREATE INDEX IX_ptgi_estudiante_fecha ON oltp_resiliencia.evaluacion_crecimiento_postraumatico(id_estudiante, fecha);
GO

/* Instrumentos identificados como sintéticos/no autorizados hasta validación local.
   No aplicar resultados reales a estudiantes hasta que se confirme la versión autorizada. */
IF NOT EXISTS (
    SELECT 1 FROM oltp_resiliencia.instrumento_evaluacion
    WHERE codigo_instrumento='BRS-6' AND version_instrumento='SYNTHETIC-TEST-ONLY'
)
BEGIN
    INSERT INTO oltp_resiliencia.instrumento_evaluacion
    (codigo_instrumento,nombre,version_instrumento,numero_items,puntaje_minimo,puntaje_maximo,estado_validacion)
    VALUES ('BRS-6',N'Brief Resilience Scale',N'SYNTHETIC-TEST-ONLY',6,1,5,N'Pendiente de validación local — sintético');
END;

IF NOT EXISTS (
    SELECT 1 FROM oltp_resiliencia.instrumento_evaluacion
    WHERE codigo_instrumento='PTGI-21' AND version_instrumento='SYNTHETIC-TEST-ONLY'
)
BEGIN
    INSERT INTO oltp_resiliencia.instrumento_evaluacion
    (codigo_instrumento,nombre,version_instrumento,numero_items,puntaje_minimo,puntaje_maximo,estado_validacion)
    VALUES ('PTGI-21',N'Posttraumatic Growth Inventory',N'SYNTHETIC-TEST-ONLY',21,0,5,N'Pendiente de validación local — sintético');
END;
GO

/* Las contraseñas sintéticas NO se insertan desde SQL.
   El servicio backend genera hashes scrypt versionados y guarda solo password_hash. */
PRINT N'001_oltp.sql: estructura OLTP creada/verificada.';
GO

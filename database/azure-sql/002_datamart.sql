/*
  RESILIAUNT — Azure SQL Database
  Script: 002_datamart.sql
  Modelo dimensional oficial: 9 dimensiones conformadas + 7 tablas de hechos.
  Basado en las secciones 2.7–3.3 del informe dimensional final.
*/
SET NOCOUNT ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = N'datamart_resiliencia')
    EXEC(N'CREATE SCHEMA datamart_resiliencia AUTHORIZATION dbo;');
GO

/* DIMENSIONES */
IF OBJECT_ID(N'datamart_resiliencia.dim_tiempo', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_tiempo (
        tiempo_key INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_tiempo PRIMARY KEY,
        fecha      DATE NOT NULL,
        fecha_key  INT NOT NULL,
        dia        TINYINT NOT NULL,
        mes        TINYINT NOT NULL,
        trimestre  TINYINT NOT NULL,
        anio       SMALLINT NOT NULL,
        CONSTRAINT UQ_dim_tiempo_fecha UNIQUE (fecha),
        CONSTRAINT UQ_dim_tiempo_fecha_key UNIQUE (fecha_key),
        CONSTRAINT CK_dim_tiempo_dia CHECK (dia BETWEEN 1 AND 31),
        CONSTRAINT CK_dim_tiempo_mes CHECK (mes BETWEEN 1 AND 12),
        CONSTRAINT CK_dim_tiempo_trimestre CHECK (trimestre BETWEEN 1 AND 4)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_estudiante', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_estudiante (
        estudiante_key       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_estudiante PRIMARY KEY,
        codigo_universitario VARCHAR(20) NOT NULL,
        nombre               NVARCHAR(150) NULL,
        edad                 TINYINT NULL,
        genero               NVARCHAR(20) NULL,
        ciclo_academico      TINYINT NULL,
        turno                NVARCHAR(20) NULL,
        fecha_inicio_vigencia DATE NOT NULL,
        fecha_fin_vigencia    DATE NULL,
        es_actual             BIT NOT NULL,
        CONSTRAINT CK_dim_estudiante_vigencia CHECK (
            fecha_fin_vigencia IS NULL OR fecha_fin_vigencia >= fecha_inicio_vigencia
        )
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'datamart_resiliencia.dim_estudiante') AND name=N'UX_dim_estudiante_actual')
    CREATE UNIQUE INDEX UX_dim_estudiante_actual ON datamart_resiliencia.dim_estudiante(codigo_universitario) WHERE es_actual=1;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'datamart_resiliencia.dim_estudiante') AND name=N'IX_dim_estudiante_codigo_vigencia')
    CREATE INDEX IX_dim_estudiante_codigo_vigencia ON datamart_resiliencia.dim_estudiante(codigo_universitario,fecha_inicio_vigencia,fecha_fin_vigencia);
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_terapeuta', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_terapeuta (
        terapeuta_key  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_terapeuta PRIMARY KEY,
        codigo_terapeuta VARCHAR(20) NOT NULL,
        nombre         NVARCHAR(150) NULL,
        especialidad   NVARCHAR(100) NULL,
        CONSTRAINT UQ_dim_terapeuta_codigo UNIQUE (codigo_terapeuta)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_sala_terapia', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_sala_terapia (
        sala_key     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_sala_terapia PRIMARY KEY,
        codigo_sala  VARCHAR(20) NOT NULL,
        nombre_sala  NVARCHAR(100) NULL,
        pabellon     NVARCHAR(100) NULL,
        modalidad    NVARCHAR(50) NULL,
        CONSTRAINT UQ_dim_sala_codigo UNIQUE (codigo_sala)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_habito', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_habito (
        habito_key    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_habito PRIMARY KEY,
        codigo_habito VARCHAR(20) NOT NULL,
        nombre        NVARCHAR(100) NULL,
        categoria     NVARCHAR(50) NULL,
        CONSTRAINT UQ_dim_habito_codigo UNIQUE (codigo_habito)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_intensidad', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_intensidad (
        intensidad_key INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_intensidad PRIMARY KEY,
        nivel          NVARCHAR(20) NOT NULL,
        CONSTRAINT UQ_dim_intensidad_nivel UNIQUE (nivel),
        CONSTRAINT CK_dim_intensidad_nivel CHECK (nivel IN (N'Alta', N'Media', N'Baja'))
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_meta_categoria', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_meta_categoria (
        meta_key  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_meta_categoria PRIMARY KEY,
        categoria NVARCHAR(50) NOT NULL,
        CONSTRAINT UQ_dim_meta_categoria UNIQUE (categoria),
        CONSTRAINT CK_dim_meta_categoria CHECK (categoria IN (N'Salud', N'Social', N'Laboral'))
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_red_apoyo', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_red_apoyo (
        red_key INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_red_apoyo PRIMARY KEY,
        nivel   NVARCHAR(20) NOT NULL,
        CONSTRAINT UQ_dim_red_apoyo_nivel UNIQUE (nivel),
        CONSTRAINT CK_dim_red_apoyo_nivel CHECK (nivel IN (N'Alta', N'Media', N'Baja'))
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.dim_instrumento', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.dim_instrumento (
        instrumento_key    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_dim_instrumento PRIMARY KEY,
        codigo_instrumento VARCHAR(30) NOT NULL,
        nombre             NVARCHAR(150) NOT NULL,
        version_instrumento NVARCHAR(40) NOT NULL,
        numero_items       TINYINT NOT NULL,
        puntaje_minimo     TINYINT NOT NULL,
        puntaje_maximo     TINYINT NOT NULL,
        estado_validacion  NVARCHAR(50) NOT NULL,
        CONSTRAINT UQ_dim_instrumento_version UNIQUE (codigo_instrumento, version_instrumento),
        CONSTRAINT CK_dim_instrumento_rango CHECK (
            numero_items > 0 AND puntaje_maximo >= puntaje_minimo
        )
    );
END;
GO

/* HECHOS: cada tabla respeta su grano; no combinar hechos distintos en una misma consulta sin agregarlos antes. */
IF OBJECT_ID(N'datamart_resiliencia.fact_evaluacion_clinica', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_evaluacion_clinica (
        tiempo_key                 INT NOT NULL,
        estudiante_key             INT NOT NULL,
        terapeuta_key              INT NOT NULL,
        sala_key                   INT NOT NULL,
        id_evaluacion_oltp         BIGINT NOT NULL,
        pensamientos_intrusivos    DECIMAL(6,2) NOT NULL,
        periodo_referencia_dias    SMALLINT NOT NULL,
        CONSTRAINT PK_fact_evaluacion_clinica PRIMARY KEY
            (tiempo_key, estudiante_key, terapeuta_key, sala_key, id_evaluacion_oltp),
        CONSTRAINT FK_fact_clinica_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_clinica_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_clinica_terapeuta FOREIGN KEY (terapeuta_key)
            REFERENCES datamart_resiliencia.dim_terapeuta(terapeuta_key),
        CONSTRAINT FK_fact_clinica_sala FOREIGN KEY (sala_key)
            REFERENCES datamart_resiliencia.dim_sala_terapia(sala_key),
        CONSTRAINT CK_fact_clinica_valores CHECK (
            pensamientos_intrusivos >= 0 AND periodo_referencia_dias > 0
        )
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.fact_sesion_terapia', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_sesion_terapia (
        tiempo_key          INT NOT NULL,
        estudiante_key      INT NOT NULL,
        terapeuta_key       INT NOT NULL,
        sala_key            INT NOT NULL,
        id_sesion_oltp      BIGINT NOT NULL,
        sesiones_realizadas TINYINT NOT NULL,
        CONSTRAINT PK_fact_sesion_terapia PRIMARY KEY
            (tiempo_key, estudiante_key, terapeuta_key, sala_key, id_sesion_oltp),
        CONSTRAINT FK_fact_sesion_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_sesion_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_sesion_terapeuta FOREIGN KEY (terapeuta_key)
            REFERENCES datamart_resiliencia.dim_terapeuta(terapeuta_key),
        CONSTRAINT FK_fact_sesion_sala FOREIGN KEY (sala_key)
            REFERENCES datamart_resiliencia.dim_sala_terapia(sala_key),
        CONSTRAINT CK_fact_sesion_realizada CHECK (sesiones_realizadas = 1)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.fact_registro_habitos', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_registro_habitos (
        tiempo_key       INT NOT NULL,
        estudiante_key   INT NOT NULL,
        habito_key       INT NOT NULL,
        intensidad_key   INT NOT NULL,
        id_registro_oltp BIGINT NOT NULL,
        dias_registrados TINYINT NOT NULL,
        CONSTRAINT PK_fact_registro_habitos PRIMARY KEY
            (tiempo_key, estudiante_key, habito_key, intensidad_key, id_registro_oltp),
        CONSTRAINT FK_fact_habito_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_habito_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_habito_habito FOREIGN KEY (habito_key)
            REFERENCES datamart_resiliencia.dim_habito(habito_key),
        CONSTRAINT FK_fact_habito_intensidad FOREIGN KEY (intensidad_key)
            REFERENCES datamart_resiliencia.dim_intensidad(intensidad_key),
        CONSTRAINT CK_fact_habito_dias CHECK (dias_registrados IN (0,1))
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.fact_metas', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_metas (
        tiempo_key          INT NOT NULL,
        estudiante_key      INT NOT NULL,
        meta_key            INT NOT NULL,
        id_meta_diaria_oltp BIGINT NOT NULL,
        metas_cumplidas     INT NOT NULL,
        metas_pendientes    INT NOT NULL,
        CONSTRAINT PK_fact_metas PRIMARY KEY
            (tiempo_key, estudiante_key, meta_key, id_meta_diaria_oltp),
        CONSTRAINT FK_fact_metas_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_metas_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_metas_categoria FOREIGN KEY (meta_key)
            REFERENCES datamart_resiliencia.dim_meta_categoria(meta_key),
        CONSTRAINT CK_fact_metas_valores CHECK (metas_cumplidas >= 0 AND metas_pendientes >= 0)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.fact_red_apoyo', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_red_apoyo (
        tiempo_key            INT NOT NULL,
        estudiante_key        INT NOT NULL,
        red_key               INT NOT NULL,
        id_registro_oltp      BIGINT NOT NULL,
        interacciones_sociales INT NOT NULL,
        CONSTRAINT PK_fact_red_apoyo PRIMARY KEY
            (tiempo_key, estudiante_key, red_key, id_registro_oltp),
        CONSTRAINT FK_fact_red_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_red_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_red_nivel FOREIGN KEY (red_key)
            REFERENCES datamart_resiliencia.dim_red_apoyo(red_key),
        CONSTRAINT CK_fact_red_interacciones CHECK (interacciones_sociales >= 0)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.fact_evaluacion_resiliencia', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_evaluacion_resiliencia (
        tiempo_key              INT NOT NULL,
        estudiante_key          INT NOT NULL,
        instrumento_key         INT NOT NULL,
        id_evaluacion_brs_oltp  BIGINT NOT NULL,
        puntaje_brs_promedio    DECIMAL(4,2) NOT NULL,
        CONSTRAINT PK_fact_evaluacion_resiliencia PRIMARY KEY
            (tiempo_key, estudiante_key, instrumento_key, id_evaluacion_brs_oltp),
        CONSTRAINT FK_fact_brs_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_brs_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_brs_instrumento FOREIGN KEY (instrumento_key)
            REFERENCES datamart_resiliencia.dim_instrumento(instrumento_key),
        CONSTRAINT CK_fact_brs_puntaje CHECK (puntaje_brs_promedio BETWEEN 1 AND 5)
    );
END;
GO

IF OBJECT_ID(N'datamart_resiliencia.fact_crecimiento_postraumatico', N'U') IS NULL
BEGIN
    CREATE TABLE datamart_resiliencia.fact_crecimiento_postraumatico (
        tiempo_key                 INT NOT NULL,
        estudiante_key             INT NOT NULL,
        instrumento_key            INT NOT NULL,
        id_evaluacion_cpt_oltp     BIGINT NOT NULL,
        puntaje_total_cpt          SMALLINT NOT NULL,
        CONSTRAINT PK_fact_crecimiento_postraumatico PRIMARY KEY
            (tiempo_key, estudiante_key, instrumento_key, id_evaluacion_cpt_oltp),
        CONSTRAINT FK_fact_ptgi_tiempo FOREIGN KEY (tiempo_key)
            REFERENCES datamart_resiliencia.dim_tiempo(tiempo_key),
        CONSTRAINT FK_fact_ptgi_estudiante FOREIGN KEY (estudiante_key)
            REFERENCES datamart_resiliencia.dim_estudiante(estudiante_key),
        CONSTRAINT FK_fact_ptgi_instrumento FOREIGN KEY (instrumento_key)
            REFERENCES datamart_resiliencia.dim_instrumento(instrumento_key),
        CONSTRAINT CK_fact_ptgi_puntaje CHECK (puntaje_total_cpt BETWEEN 0 AND 105)
    );
END;
GO

/* Índices para filtros habituales del portal y agregaciones por período. */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'datamart_resiliencia.fact_registro_habitos') AND name=N'IX_fact_habitos_estudiante_tiempo')
    CREATE INDEX IX_fact_habitos_estudiante_tiempo ON datamart_resiliencia.fact_registro_habitos(estudiante_key, tiempo_key);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'datamart_resiliencia.fact_metas') AND name=N'IX_fact_metas_estudiante_tiempo')
    CREATE INDEX IX_fact_metas_estudiante_tiempo ON datamart_resiliencia.fact_metas(estudiante_key, tiempo_key);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'datamart_resiliencia.fact_red_apoyo') AND name=N'IX_fact_red_estudiante_tiempo')
    CREATE INDEX IX_fact_red_estudiante_tiempo ON datamart_resiliencia.fact_red_apoyo(estudiante_key, tiempo_key);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'datamart_resiliencia.fact_evaluacion_resiliencia') AND name=N'IX_fact_brs_estudiante_tiempo')
    CREATE INDEX IX_fact_brs_estudiante_tiempo ON datamart_resiliencia.fact_evaluacion_resiliencia(estudiante_key, tiempo_key);
GO

PRINT N'002_datamart.sql: 9 dimensiones y 7 hechos creados/verificados.';
GO

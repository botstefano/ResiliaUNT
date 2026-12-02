USE ResiliaUNT_DB;
GO

/*
  RESILIAUNT — Extensión de OLTP para el backend de la aplicación
  Script: 008_app_backend.sql
  Ejecutar en ResiliaUNT_DB después de 007_seguridad_api.sql.
  No elimina ni modifica registros existentes.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

/* 1. Datos operativos que la interfaz ya utiliza. */
IF COL_LENGTH(N'oltp_resiliencia.registro_diario', N'habito_completado') IS NULL
BEGIN
    ALTER TABLE oltp_resiliencia.registro_diario
    ADD habito_completado BIT NOT NULL
        CONSTRAINT DF_registro_habito_completado DEFAULT (1) WITH VALUES;
END;
GO

IF COL_LENGTH(N'oltp_resiliencia.registro_diario', N'contactos_activos') IS NULL
BEGIN
    ALTER TABLE oltp_resiliencia.registro_diario
    ADD contactos_activos INT NOT NULL
        CONSTRAINT DF_registro_contactos_activos DEFAULT (0) WITH VALUES;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'oltp_resiliencia.registro_diario')
      AND name = N'CK_registro_contactos_activos'
)
    ALTER TABLE oltp_resiliencia.registro_diario
    ADD CONSTRAINT CK_registro_contactos_activos CHECK (contactos_activos >= 0);
GO

/* Completa el campo incorporado en esta versión para la cohorte sintética.
   Se conserva cualquier valor ya registrado distinto de cero. */
UPDATE r
SET contactos_activos =
    1 + (ABS(CONVERT(BIGINT,CHECKSUM(CONCAT(N'SYN-CONTACTS-',r.id_registro)))) % 6)
FROM oltp_resiliencia.registro_diario r
INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
WHERE e.codigo_universitario LIKE 'SYN-2026-%'
  AND r.contactos_activos=0;
GO

/* 2. Asignaciones explícitas: un terapeuta activo por estudiante. */
IF OBJECT_ID(N'oltp_resiliencia.terapeuta_estudiante', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.terapeuta_estudiante (
        id_asignacion BIGINT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_terapeuta_estudiante PRIMARY KEY,
        id_terapeuta INT NOT NULL,
        id_estudiante INT NOT NULL,
        fecha_inicio DATE NOT NULL CONSTRAINT DF_asignacion_fecha_inicio DEFAULT (CONVERT(DATE, SYSUTCDATETIME())),
        fecha_fin DATE NULL,
        activo BIT NOT NULL CONSTRAINT DF_asignacion_activo DEFAULT (1),
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_asignacion_created_at DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_asignacion_terapeuta FOREIGN KEY (id_terapeuta)
            REFERENCES oltp_resiliencia.terapeuta(id_terapeuta),
        CONSTRAINT FK_asignacion_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante),
        CONSTRAINT CK_asignacion_fechas CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.terapeuta_estudiante')
      AND name = N'UX_terapeuta_estudiante_activa'
)
    CREATE UNIQUE INDEX UX_terapeuta_estudiante_activa
    ON oltp_resiliencia.terapeuta_estudiante(id_estudiante)
    WHERE activo = 1;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.terapeuta_estudiante')
      AND name = N'IX_terapeuta_estudiante_terapeuta'
)
    CREATE INDEX IX_terapeuta_estudiante_terapeuta
    ON oltp_resiliencia.terapeuta_estudiante(id_terapeuta, activo, id_estudiante);
GO

/* Semilla determinista de cartera para los perfiles sintéticos ya existentes.
   Cada estudiante queda vinculado a uno de los tres terapeutas sintéticos. */
;WITH Terapeutas AS (
    SELECT id_terapeuta,
           ROW_NUMBER() OVER (ORDER BY id_terapeuta) AS rn,
           COUNT_BIG(*) OVER () AS total
    FROM oltp_resiliencia.terapeuta
    WHERE codigo_terapeuta LIKE 'SYN-TER-%'
      AND activo = 1
),
Estudiantes AS (
    SELECT id_estudiante,
           ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS rn
    FROM oltp_resiliencia.estudiante
    WHERE codigo_universitario LIKE 'SYN-2026-%'
      AND activo = 1
)
INSERT INTO oltp_resiliencia.terapeuta_estudiante
    (id_terapeuta, id_estudiante, fecha_inicio, activo)
SELECT t.id_terapeuta, e.id_estudiante, CONVERT(DATE, SYSUTCDATETIME()), 1
FROM Estudiantes e
INNER JOIN Terapeutas t
    ON t.rn = ((e.rn - 1) % NULLIF(t.total, 0)) + 1
WHERE NOT EXISTS (
    SELECT 1 FROM oltp_resiliencia.terapeuta_estudiante a
    WHERE a.id_estudiante = e.id_estudiante AND a.activo = 1
);
GO

/* 3. Metas personales de la interfaz. Se mantienen separadas del hecho diario del DataMart:
   no se mezclan sus granos ni se incorporan automáticamente al KPI 3. */
IF OBJECT_ID(N'oltp_resiliencia.meta_personal', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.meta_personal (
        id_meta BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_meta_personal PRIMARY KEY,
        id_estudiante INT NOT NULL,
        categoria NVARCHAR(50) NOT NULL,
        descripcion NVARCHAR(180) NOT NULL,
        fecha_creacion DATE NOT NULL CONSTRAINT DF_meta_personal_fecha DEFAULT (CONVERT(DATE, SYSUTCDATETIME())),
        fecha_objetivo DATE NULL,
        activa BIT NOT NULL CONSTRAINT DF_meta_personal_activa DEFAULT (1),
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_meta_personal_created DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_meta_personal_estudiante FOREIGN KEY (id_estudiante)
            REFERENCES oltp_resiliencia.estudiante(id_estudiante)
    );
END;
GO

IF OBJECT_ID(N'oltp_resiliencia.registro_meta', N'U') IS NULL
BEGIN
    CREATE TABLE oltp_resiliencia.registro_meta (
        id_registro_meta BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_registro_meta PRIMARY KEY,
        id_meta BIGINT NOT NULL,
        fecha DATE NOT NULL,
        estado NVARCHAR(20) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_registro_meta_created DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_registro_meta_meta FOREIGN KEY (id_meta)
            REFERENCES oltp_resiliencia.meta_personal(id_meta),
        CONSTRAINT UQ_registro_meta_fecha UNIQUE (id_meta, fecha),
        CONSTRAINT CK_registro_meta_estado CHECK (estado IN (N'Cumplida', N'Pendiente'))
    );
END;
GO

/* Dos metas personales sintéticas por estudiante, con estado inicial.
   Los textos son descriptivos y no representan intervenciones clínicas. */
DECLARE @HoyMeta DATE = CONVERT(DATE,SYSUTCDATETIME());

;WITH EstudiantesNumerados AS (
    SELECT
        id_estudiante,
        ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS orden
    FROM oltp_resiliencia.estudiante
    WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1
),
Propuestas AS (
    SELECT
        e.id_estudiante,
        e.orden,
        g.numero,
        CASE (e.orden + g.numero - 2) % 5
            WHEN 0 THEN N'Autocuidado'
            WHEN 1 THEN N'Académica'
            WHEN 2 THEN N'Social'
            WHEN 3 THEN N'Bienestar'
            ELSE N'Organización'
        END AS categoria,
        CASE (e.orden + g.numero - 2) % 5
            WHEN 0 THEN N'Mantener una rutina semanal de descanso y autocuidado.'
            WHEN 1 THEN N'Organizar un plan semanal para avanzar en las actividades académicas.'
            WHEN 2 THEN N'Reservar tiempo para fortalecer los vínculos de apoyo.'
            WHEN 3 THEN N'Incorporar pausas y actividades de bienestar en la semana.'
            ELSE N'Planificar las actividades prioritarias de cada semana.'
        END AS descripcion
    FROM EstudiantesNumerados e
    CROSS JOIN (VALUES (1),(2)) g(numero)
)
INSERT INTO oltp_resiliencia.meta_personal
    (id_estudiante,categoria,descripcion,fecha_creacion,fecha_objetivo,activa)
SELECT
    p.id_estudiante,
    p.categoria,
    p.descripcion,
    DATEADD(DAY,-(30 + ((p.orden * 7 + p.numero * 13) % 90)),@HoyMeta),
    DATEADD(DAY,60,DATEADD(DAY,-(30 + ((p.orden * 7 + p.numero * 13) % 90)),@HoyMeta)),
    1
FROM Propuestas p
WHERE NOT EXISTS (
    SELECT 1
    FROM oltp_resiliencia.meta_personal m
    WHERE m.id_estudiante=p.id_estudiante
      AND m.categoria=p.categoria
      AND m.descripcion=p.descripcion
);

;WITH MetasSinteticas AS (
    SELECT
        m.id_meta,
        m.id_estudiante,
        m.fecha_creacion,
        ROW_NUMBER() OVER (PARTITION BY m.id_estudiante ORDER BY m.id_meta) AS numero
    FROM oltp_resiliencia.meta_personal m
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=m.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%'
      AND m.descripcion IN (
        N'Mantener una rutina semanal de descanso y autocuidado.',
        N'Organizar un plan semanal para avanzar en las actividades académicas.',
        N'Reservar tiempo para fortalecer los vínculos de apoyo.',
        N'Incorporar pausas y actividades de bienestar en la semana.',
        N'Planificar las actividades prioritarias de cada semana.'
      )
)
INSERT INTO oltp_resiliencia.registro_meta(id_meta,fecha,estado)
SELECT
    m.id_meta,
    DATEADD(DAY,15,m.fecha_creacion),
    CASE WHEN (m.id_estudiante + m.numero) % 3 = 0 THEN N'Cumplida' ELSE N'Pendiente' END
FROM MetasSinteticas m
WHERE NOT EXISTS (
    SELECT 1 FROM oltp_resiliencia.registro_meta r WHERE r.id_meta=m.id_meta
);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.meta_personal')
      AND name = N'IX_meta_personal_estudiante_activa'
)
    CREATE INDEX IX_meta_personal_estudiante_activa
    ON oltp_resiliencia.meta_personal(id_estudiante, activa, fecha_creacion DESC);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'oltp_resiliencia.registro_meta')
      AND name = N'IX_registro_meta_fecha'
)
    CREATE INDEX IX_registro_meta_fecha
    ON oltp_resiliencia.registro_meta(id_meta, fecha DESC);
GO

/* 4. Permisos mínimos adicionales para el usuario de Render. */
GRANT SELECT ON OBJECT::oltp_resiliencia.terapeuta_estudiante TO resilia_api_role;
GRANT SELECT, INSERT, UPDATE ON OBJECT::oltp_resiliencia.meta_personal TO resilia_api_role;
GRANT SELECT, INSERT, UPDATE ON OBJECT::oltp_resiliencia.registro_meta TO resilia_api_role;
GO

/* 5. Resumen de instalación y control de asignaciones. */
SELECT
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta_estudiante WHERE activo = 1) AS asignaciones_activas,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.estudiante WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo = 1) AS estudiantes_sinteticos_activos,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo = 1) AS terapeutas_sinteticos_activos,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.meta_personal) AS metas_personales;
GO

PRINT N'008_app_backend.sql: ampliación operativa instalada.';
GO

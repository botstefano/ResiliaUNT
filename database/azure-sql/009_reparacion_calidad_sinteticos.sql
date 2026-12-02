/*
  RESILIAUNT — Reparación idempotente de calidad de datos sintéticos
  Script: 009_reparacion_calidad_sinteticos.sql
  Ejecutar en ResiliaUNT_DB después de 008_app_backend.sql.

  Corrige nombres y hábitos reutilizados por la semilla anterior, completa
  contactos y metas personales, y normaliza DATETIME2 de sesiones de la cohorte
  sintética a UTC (la interfaz los presenta en America/Lima).

  No modifica contraseñas, hashes, correos, códigos, asignaciones ni respuestas
  BRS/PTGI. No elimina datos. Puede volver a ejecutarse sin duplicar metas ni
  volver a desplazar las horas ya normalizadas.
*/
USE ResiliaUNT_DB;
GO
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID(N'oltp_resiliencia.estudiante', N'U') IS NULL
    THROW 51090, 'Falta oltp_resiliencia.estudiante. Ejecute primero los scripts 001-008.', 1;
IF OBJECT_ID(N'oltp_resiliencia.registro_diario', N'U') IS NULL
    THROW 51091, 'Falta oltp_resiliencia.registro_diario.', 1;
IF OBJECT_ID(N'oltp_resiliencia.meta_personal', N'U') IS NULL
    THROW 51092, 'Falta oltp_resiliencia.meta_personal. Ejecute 008_app_backend.sql.', 1;
IF OBJECT_ID(N'oltp_resiliencia.terapeuta_estudiante', N'U') IS NULL
    THROW 51094, 'Falta oltp_resiliencia.terapeuta_estudiante. Ejecute 008_app_backend.sql.', 1;
IF COL_LENGTH(N'oltp_resiliencia.registro_diario', N'contactos_activos') IS NULL
    THROW 51093, 'Falta la columna contactos_activos. Ejecute 008_app_backend.sql.', 1;

IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.estudiante
    WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1) <> 200
    THROW 51095, 'Se esperaban exactamente 200 estudiantes sintéticos activos.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta
    WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1) <> 3
    THROW 51096, 'Se esperaban exactamente 3 terapeutas sintéticos activos.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.sala_terapia
    WHERE codigo_sala LIKE 'SYN-SAL-%') <> 3
    THROW 51097, 'Se esperaban exactamente 3 salas sintéticas.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.habito
    WHERE codigo_habito LIKE 'SYN-HAB-%' AND activo=1) <> 3
    THROW 51098, 'Se esperaban exactamente 3 hábitos sintéticos activos.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta_estudiante a
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=a.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%' AND a.activo=1) <> 200
    THROW 51099, 'Se esperaban exactamente 200 asignaciones profesionales activas.', 1;

BEGIN TRY
    BEGIN TRANSACTION;

    DECLARE @Nombres TABLE (nombre_id INT IDENTITY(1,1) PRIMARY KEY, nombre NVARCHAR(40) NOT NULL);
    DECLARE @Apellidos TABLE (apellido_id INT IDENTITY(1,1) PRIMARY KEY, apellido NVARCHAR(50) NOT NULL);

    INSERT INTO @Nombres(nombre) VALUES
        (N'Ana'),(N'María'),(N'Lucía'),(N'Valeria'),(N'Carlos'),(N'Juan'),
        (N'Pedro'),(N'Diego'),(N'Andrés'),(N'Rosa'),(N'Sofía'),(N'Camila'),
        (N'Gabriela'),(N'Luis'),(N'Javier'),(N'Paola'),(N'Andrea'),(N'Miguel');

    INSERT INTO @Apellidos(apellido) VALUES
        (N'García'),(N'Rodríguez'),(N'Mendoza'),(N'Flores'),(N'Pérez'),
        (N'Torres'),(N'Ramírez'),(N'Vargas'),(N'Rojas'),(N'Castillo'),
        (N'Ruiz'),(N'Morales'),(N'Vásquez'),(N'Chávez'),(N'Fernández');

    DECLARE @CantidadNombres INT = (SELECT COUNT(*) FROM @Nombres);
    DECLARE @CantidadApellidos INT = (SELECT COUNT(*) FROM @Apellidos);

    /* Las combinaciones indexadas producen 200 nombres distintos y reproducibles. */
    ;WITH EstudiantesNumerados AS (
        SELECT
            id_estudiante,
            ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS numero
        FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%'
          AND activo=1
    )
    SELECT
        e.id_estudiante,
        CONCAT(n.nombre,N' ',a1.apellido,N' ',a2.apellido) AS nombre_nuevo
    INTO #NombresCorregidos
    FROM EstudiantesNumerados e
    INNER JOIN @Nombres n
        ON n.nombre_id=((e.numero-1)%@CantidadNombres)+1
    INNER JOIN @Apellidos a1
        ON a1.apellido_id=(((e.numero-1)/@CantidadNombres)%@CantidadApellidos)+1
    INNER JOIN @Apellidos a2
        ON a2.apellido_id=((e.numero*7-1)%@CantidadApellidos)+1;

    UPDATE e
    SET e.nombre=n.nombre_nuevo,
        e.fecha_actualizacion=SYSUTCDATETIME()
    FROM oltp_resiliencia.estudiante e
    INNER JOIN #NombresCorregidos n ON n.id_estudiante=e.id_estudiante
    WHERE ISNULL(e.nombre,N'')<>n.nombre_nuevo;

    /* El nombre anterior era un error de generación, no un cambio histórico
       de identidad; corregimos el rótulo en todas las versiones SCD2. */
    IF OBJECT_ID(N'datamart_resiliencia.dim_estudiante', N'U') IS NOT NULL
    BEGIN
        UPDATE d
        SET d.nombre=n.nombre_nuevo
        FROM datamart_resiliencia.dim_estudiante d
        INNER JOIN oltp_resiliencia.estudiante e
            ON e.codigo_universitario=d.codigo_universitario
        INNER JOIN #NombresCorregidos n
            ON n.id_estudiante=e.id_estudiante
        WHERE ISNULL(d.nombre,N'')<>n.nombre_nuevo;
    END;

    /* Distribuye los tres hábitos en un patrón estable y equilibrado. */
    ;WITH RegistrosNumerados AS (
        SELECT
            r.id_registro,
            ROW_NUMBER() OVER (ORDER BY r.id_estudiante,r.fecha,r.id_registro) AS numero
        FROM oltp_resiliencia.registro_diario r
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
    ),
    HabitosNumerados AS (
        SELECT
            h.id_habito,
            ROW_NUMBER() OVER (ORDER BY h.codigo_habito) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.habito h
        WHERE h.codigo_habito LIKE 'SYN-HAB-%'
          AND h.activo=1
    )
    UPDATE r
    SET r.id_habito=h.id_habito
    FROM oltp_resiliencia.registro_diario r
    INNER JOIN RegistrosNumerados rn ON rn.id_registro=r.id_registro
    INNER JOIN HabitosNumerados h
        ON h.numero=((rn.numero-1)%h.total)+1;

    /* Completa contactos activos que la versión anterior de 008 dejó en cero. */
    UPDATE r
    SET r.contactos_activos =
        1 + (ABS(CONVERT(BIGINT,CHECKSUM(CONCAT(N'SYN-CONTACTS-',r.id_registro)))) % 6)
    FROM oltp_resiliencia.registro_diario r
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%'
      AND r.contactos_activos=0;

    /* La semilla antigua guardó 09:00 como hora local en DATETIME2.
       El backend serializa DATETIME2 como UTC; se corrige a 14:00Z para que
       la interfaz muestre 09:00 en America/Lima. Solo actualiza filas seed
       que aún tengan la hora antigua; una segunda ejecución no las desplaza. */
    UPDATE s
    SET fecha_hora_inicio=DATEADD(HOUR,5,s.fecha_hora_inicio),
        fecha_hora_fin=CASE
            WHEN s.fecha_hora_fin IS NULL THEN NULL
            ELSE DATEADD(HOUR,5,s.fecha_hora_fin)
        END
    FROM oltp_resiliencia.sesion_terapia s
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%'
      AND s.observacion_operativa=N'Registro sintético para pruebas del sistema'
      AND DATEPART(HOUR,s.fecha_hora_inicio)=9;

    /* Las evaluaciones y sesiones existentes se alinean a la cartera
       profesional actual. Así la agenda del terapeuta refleja las asignaciones
       de 008 y no un terapeuta aleatorio diferente. */
    UPDATE ec
    SET ec.id_terapeuta=a.id_terapeuta
    FROM oltp_resiliencia.evaluacion_clinica ec
    INNER JOIN oltp_resiliencia.terapeuta_estudiante a
        ON a.id_estudiante=ec.id_estudiante
       AND a.activo=1
       AND a.fecha_inicio<=CONVERT(DATE,SYSUTCDATETIME())
       AND (a.fecha_fin IS NULL OR a.fecha_fin>=CONVERT(DATE,SYSUTCDATETIME()))
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=ec.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%';

    UPDATE s
    SET s.id_terapeuta=a.id_terapeuta
    FROM oltp_resiliencia.sesion_terapia s
    INNER JOIN oltp_resiliencia.terapeuta_estudiante a
        ON a.id_estudiante=s.id_estudiante
       AND a.activo=1
       AND a.fecha_inicio<=CONVERT(DATE,SYSUTCDATETIME())
       AND (a.fecha_fin IS NULL OR a.fecha_fin>=CONVERT(DATE,SYSUTCDATETIME()))
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%';

    UPDATE c
    SET c.id_terapeuta=a.id_terapeuta
    FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico c
    INNER JOIN oltp_resiliencia.terapeuta_estudiante a
        ON a.id_estudiante=c.id_estudiante
       AND a.activo=1
       AND a.fecha_inicio<=CONVERT(DATE,SYSUTCDATETIME())
       AND (a.fecha_fin IS NULL OR a.fecha_fin>=CONVERT(DATE,SYSUTCDATETIME()))
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=c.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%';

    /* Distribuye también las salas de los registros históricos de forma
       equilibrada por estudiante, rotando Individual, Grupal y Virtual. */
    ;WITH SalasNumeradas AS (
        SELECT
            id_sala,
            ROW_NUMBER() OVER (ORDER BY id_sala) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.sala_terapia
        WHERE codigo_sala LIKE 'SYN-SAL-%'
    ),
    EvaluacionesNumeradas AS (
        SELECT
            c.id_evaluacion,
            ROW_NUMBER() OVER (PARTITION BY c.id_estudiante ORDER BY c.fecha,c.id_evaluacion) AS numero
        FROM oltp_resiliencia.evaluacion_clinica c
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=c.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
    )
    UPDATE c
    SET c.id_sala=s.id_sala
    FROM oltp_resiliencia.evaluacion_clinica c
    INNER JOIN EvaluacionesNumeradas n ON n.id_evaluacion=c.id_evaluacion
    INNER JOIN SalasNumeradas s ON s.numero=((n.numero-1)%s.total)+1;

    ;WITH SalasNumeradas AS (
        SELECT
            id_sala,
            ROW_NUMBER() OVER (ORDER BY id_sala) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.sala_terapia
        WHERE codigo_sala LIKE 'SYN-SAL-%'
    ),
    SesionesNumeradas AS (
        SELECT
            s.id_sesion,
            ROW_NUMBER() OVER (PARTITION BY s.id_estudiante ORDER BY s.fecha_hora_inicio,s.id_sesion) AS numero
        FROM oltp_resiliencia.sesion_terapia s
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
    )
    UPDATE s
    SET s.id_sala=room.id_sala
    FROM oltp_resiliencia.sesion_terapia s
    INNER JOIN SesionesNumeradas n ON n.id_sesion=s.id_sesion
    INNER JOIN SalasNumeradas room ON room.numero=((n.numero-1)%room.total)+1;

    /* Dos metas personales sintéticas por estudiante. NOT EXISTS impide
       duplicarlas si el script se vuelve a ejecutar. */
    DECLARE @HoyMeta DATE=CONVERT(DATE,SYSUTCDATETIME());

    ;WITH EstudiantesNumerados AS (
        SELECT
            id_estudiante,
            ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS orden
        FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%'
          AND activo=1
    ),
    Propuestas AS (
        SELECT
            e.id_estudiante,
            e.orden,
            g.numero,
            CASE (e.orden+g.numero-2)%5
                WHEN 0 THEN N'Autocuidado'
                WHEN 1 THEN N'Académica'
                WHEN 2 THEN N'Social'
                WHEN 3 THEN N'Bienestar'
                ELSE N'Organización'
            END AS categoria,
            CASE (e.orden+g.numero-2)%5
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
        DATEADD(DAY,-(30+((p.orden*7+p.numero*13)%90)),@HoyMeta),
        DATEADD(DAY,60,DATEADD(DAY,-(30+((p.orden*7+p.numero*13)%90)),@HoyMeta)),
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
        CASE WHEN (m.id_estudiante+m.numero)%3=0 THEN N'Cumplida' ELSE N'Pendiente' END
    FROM MetasSinteticas m
    WHERE NOT EXISTS (
        SELECT 1 FROM oltp_resiliencia.registro_meta r WHERE r.id_meta=m.id_meta
    );

    /* Controles transaccionales: cualquier incumplimiento revierte la reparación. */
    IF (SELECT COUNT(DISTINCT nombre) FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1)<>200
        THROW 51100, 'La reparación no produjo 200 nombres sintéticos distintos.', 1;

    IF (SELECT COUNT(DISTINCT r.id_habito)
        FROM oltp_resiliencia.registro_diario r
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%')<>3
        THROW 51101, 'La reparación no distribuyó los tres hábitos sintéticos.', 1;

    IF EXISTS (
        SELECT 1
        FROM oltp_resiliencia.registro_diario r
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND (r.contactos_activos<1 OR r.contactos_activos>6)
    )
        THROW 51102, 'Hay registros sintéticos con contactos activos fuera del rango 1-6.', 1;

    IF EXISTS (
        SELECT 1
        FROM oltp_resiliencia.estudiante e
        OUTER APPLY (
            SELECT COUNT_BIG(*) AS cantidad
            FROM oltp_resiliencia.meta_personal m
            WHERE m.id_estudiante=e.id_estudiante
              AND m.activa=1
              AND m.descripcion IN (
                N'Mantener una rutina semanal de descanso y autocuidado.',
                N'Organizar un plan semanal para avanzar en las actividades académicas.',
                N'Reservar tiempo para fortalecer los vínculos de apoyo.',
                N'Incorporar pausas y actividades de bienestar en la semana.',
                N'Planificar las actividades prioritarias de cada semana.'
              )
        ) metas
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND e.activo=1
          AND metas.cantidad<2
    )
        THROW 51103, 'Al menos un estudiante sintético no tiene dos metas personales.', 1;

    IF EXISTS (
        SELECT 1
        FROM oltp_resiliencia.sesion_terapia s
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
        INNER JOIN oltp_resiliencia.terapeuta_estudiante a
            ON a.id_estudiante=s.id_estudiante AND a.activo=1
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND (s.id_terapeuta<>a.id_terapeuta OR DATEPART(HOUR,s.fecha_hora_inicio)<>14)
    )
        THROW 51104, 'Hay sesiones sintéticas fuera de la cartera o con hora UTC incorrecta.', 1;

    IF (SELECT COUNT(DISTINCT s.id_sala)
        FROM oltp_resiliencia.sesion_terapia s
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%')<>3
        THROW 51105, 'Las sesiones sintéticas no cubren las tres salas.', 1;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO

/* Actualiza dimensiones y recarga los siete hechos desde OLTP (aprox. 77.855
   filas). Es una única ejecución acotada para que el DataMart refleje la reparación. */
EXEC etl_resiliencia.usp_cargar_datamart_resiliencia;
GO

/* Validación final: 200 nombres distintos, tres hábitos, contactos variados
   y dos metas personales por cada estudiante de prueba. */
SELECT
    COUNT_BIG(*) AS estudiantes_sinteticos,
    COUNT(DISTINCT e.nombre) AS nombres_distintos
FROM oltp_resiliencia.estudiante e
WHERE e.codigo_universitario LIKE 'SYN-2026-%';

SELECT
    h.nombre AS habito,
    COUNT_BIG(*) AS registros
FROM oltp_resiliencia.registro_diario r
INNER JOIN oltp_resiliencia.habito h ON h.id_habito=r.id_habito
INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
WHERE e.codigo_universitario LIKE 'SYN-2026-%'
GROUP BY h.nombre
ORDER BY h.nombre;

SELECT
    COUNT_BIG(*) AS registros_diarios,
    AVG(CONVERT(DECIMAL(10,2),r.contactos_activos)) AS promedio_contactos_activos,
    MIN(r.contactos_activos) AS minimo_contactos,
    MAX(r.contactos_activos) AS maximo_contactos
FROM oltp_resiliencia.registro_diario r
INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=r.id_estudiante
WHERE e.codigo_universitario LIKE 'SYN-2026-%';

SELECT
    COUNT_BIG(*) AS metas_personales,
    COUNT(DISTINCT m.id_estudiante) AS estudiantes_con_metas
FROM oltp_resiliencia.meta_personal m
INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=m.id_estudiante
WHERE e.codigo_universitario LIKE 'SYN-2026-%'
  AND m.activa=1;

SELECT
    COUNT_BIG(*) AS sesiones_sinteticas,
    SUM(CASE WHEN s.id_terapeuta<>a.id_terapeuta THEN 1 ELSE 0 END) AS sesiones_fuera_de_cartera,
    MIN(CONVERT(TIME(0),s.fecha_hora_inicio)) AS primera_hora_utc,
    MAX(CONVERT(TIME(0),s.fecha_hora_inicio)) AS ultima_hora_utc
FROM oltp_resiliencia.sesion_terapia s
INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
INNER JOIN oltp_resiliencia.terapeuta_estudiante a
    ON a.id_estudiante=s.id_estudiante AND a.activo=1
WHERE e.codigo_universitario LIKE 'SYN-2026-%';

PRINT N'009_reparacion_calidad_sinteticos.sql: reparación completada.';
GO
